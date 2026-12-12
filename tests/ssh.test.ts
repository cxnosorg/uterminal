import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { SessionManager } from '../electron/session-manager';
import { Client, Server } from 'ssh2';

function reservePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as net.AddressInfo).port;
      server.close(() => resolve(port));
    });
  });
}
function key(file) {
  const result = spawnSync('/usr/bin/ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', file], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr);
}
function hostKey() {
  return generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
    publicKeyEncoding: { type: 'pkcs1', format: 'pem' }
  }).privateKey;
}
function waitFor(check, stage, timeout = 10000) {
  return new Promise<void>((resolve, reject) => {
    const start = Date.now();
    const timer = setInterval(() => {
      if (check()) {
        clearInterval(timer);
        resolve();
      } else if (Date.now() - start > timeout) {
        clearInterval(timer);
        reject(new Error(`${stage} timed out`));
      }
    }, 25);
  });
}

test(
  'SSH shell and SFTP upload, download, deletion share a session',
  { skip: process.platform !== 'darwin' },
  async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'uterminal-ssh-'));
    let server, sessions;
    try {
      key(path.join(root, 'host'));
      key(path.join(root, 'client'));
      const port = await reservePort();
      const config = [
        `Port ${port}`,
        'ListenAddress 127.0.0.1',
        `HostKey ${root}/host`,
        `PidFile ${root}/sshd.pid`,
        `AuthorizedKeysFile ${root}/client.pub`,
        'PasswordAuthentication no',
        'KbdInteractiveAuthentication no',
        'PubkeyAuthentication yes',
        'UsePAM no',
        'StrictModes no',
        `AllowUsers ${os.userInfo().username}`,
        'Subsystem sftp /usr/libexec/sftp-server',
        'LogLevel ERROR'
      ].join('\n');
      fs.writeFileSync(path.join(root, 'sshd.conf'), config);
      server = spawn('/usr/sbin/sshd', ['-D', '-e', '-f', path.join(root, 'sshd.conf')], {
        stdio: ['ignore', 'ignore', 'pipe']
      });
      let serverError = '';
      server.stderr.on('data', (chunk) => {
        serverError += chunk;
      });
      await new Promise((resolve) => setTimeout(resolve, 300));
      assert.equal(server.exitCode, null, serverError);
      const events = [];
      const store = {
        password: async () => null,
        hostKeys: {},
        trustHost(endpoint, hash) {
          this.hostKeys[endpoint] = hash;
        }
      };
      sessions = new SessionManager(
        store,
        (_channel, data) => events.push(data),
        async () => true,
        async () => {
          throw new Error('unexpected password prompt');
        }
      );
      const connection = {
        id: 'a71f2d50-c478-4f43-95be-2e7d4a3f4751',
        kind: 'ssh',
        host: '127.0.0.1',
        port,
        username: os.userInfo().username,
        identityFile: path.join(root, 'client')
      };
      const opened = await sessions.open(connection);
      sessions.ready(opened.id);
      await waitFor(
        () => events.some((event) => event.event === 'status' && event.value === 'Connected'),
        `SSH connection: ${serverError}`
      );
      assert.ok(store.hostKeys[`127.0.0.1:${port}`]);
      sessions.input(opened.id, 'echo UTERMINAL_SSH_OK\r');
      await waitFor(
        () =>
          events.some(
            (event) => event.event === 'data' && String(Buffer.from(event.value)).includes('UTERMINAL_SSH_OK')
          ),
        'SSH shell output'
      );
      const directory = await sessions.list(opened.id, root);
      assert.equal(directory.path, fs.realpathSync(root));
      assert.ok(directory.files.some((file) => file.name === 'sshd.conf'));
      const remoteDirectory = path.join(root, 'remote');
      const localFile = path.join(root, 'local-upload.txt');
      fs.writeFileSync(localFile, 'UTerminal SFTP upload');
      await sessions.mkdir(opened.id, remoteDirectory);
      const upload = sessions.upload(opened.id, remoteDirectory, [localFile]);
      await assert.rejects(
        sessions.downloadTo(opened.id, path.join(root, 'sshd.conf'), path.join(root, 'competing-download.txt')),
        /file transfer is already in progress/
      );
      await upload;
      assert.equal(fs.readFileSync(path.join(remoteDirectory, 'local-upload.txt'), 'utf8'), 'UTerminal SFTP upload');
      const downloaded = path.join(root, 'downloaded.txt');
      await sessions.downloadTo(opened.id, path.join(remoteDirectory, 'local-upload.txt'), downloaded);
      assert.equal(fs.readFileSync(downloaded, 'utf8'), 'UTerminal SFTP upload');
      await sessions.deleteRemote(opened.id, path.join(remoteDirectory, 'local-upload.txt'));
      await sessions.deleteRemote(opened.id, remoteDirectory);
      assert.equal(fs.existsSync(remoteDirectory), false);
      sessions.close(opened.id);
    } finally {
      sessions?.closeAll();
      if (server) {
        server.kill('SIGTERM');
        if (server.exitCode === null) await new Promise((resolve) => server.once('exit', resolve));
      }
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
);

for (const source of ['client', 'shell']) {
  test(`SSH ${source} EOF disconnects without waiting for close`, async (t) => {
    const stream = new EventEmitter() as any;
    stream.stderr = new EventEmitter();
    t.mock.method(Client.prototype, 'connect', function () { return this; });
    t.mock.method(Client.prototype, 'shell', (_options, callback) => callback(null, stream));
    const end = t.mock.method(Client.prototype, 'end', function () { return this; });
    const events = [];
    const sessions = new SessionManager(
      { password: async () => null, hostKeys: {}, trustHost() { } },
      (_channel, data) => events.push(data),
      async () => true,
      async () => ''
    );
    t.mock.method(sessions, 'probeSftp', async () => { });
    try {
      const opened = await sessions.open({ kind: 'ssh', host: '127.0.0.1', port: 22 });
      sessions.ready(opened.id);
      await waitFor(() => Boolean(sessions.get(opened.id).transport), 'SSH client creation');
      const item = sessions.get(opened.id);
      const client = item.transport;
      client.emit('ready');
      assert.ok(events.some((event) => event.event === 'status' && event.value === 'Connected'));
      item.transfer = new AbortController();
      (source === 'client' ? client : stream).emit('end');
      assert.equal(item.closed, true);
      assert.equal(item.transfer.signal.aborted, true);
      assert.equal(sessions.active.has(opened.id), false);
      assert.equal(end.mock.callCount(), 1);
      stream.emit('close');
      client.emit('close');
      assert.equal(events.filter((event) => event.event === 'status' && event.value === 'Disconnected').length, 1);
      assert.equal(end.mock.callCount(), 1);
    } finally {
      sessions.closeAll();
    }
  });
}

test('a failed Telnet session closes its socket', async () => {
  let peer: net.Socket | null = null;
  const server = net.createServer((socket) => {
    peer = socket;
  });
  const events = [];
  const store = { password: async () => null, hostKeys: {}, trustHost() { } };
  const sessions = new SessionManager(
    store,
    (_channel, data) => events.push(data),
    async () => true,
    async () => ''
  );
  try {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const opened = await sessions.open({
      kind: 'telnet',
      host: '127.0.0.1',
      port: (server.address() as net.AddressInfo).port
    });
    sessions.ready(opened.id);
    await waitFor(
      () => events.some((event) => event.event === 'status' && event.value === 'Connected'),
      'Telnet connection'
    );
    sessions.get(opened.id).transport.setTimeout(20);
    await waitFor(
      () => events.some((event) => event.event === 'status' && event.value === 'Connection failed'),
      'Telnet timeout'
    );
    await waitFor(() => peer?.destroyed === true, 'Telnet socket close');
    assert.equal(sessions.active.has(opened.id), false);
  } finally {
    sessions.closeAll();
    peer?.destroy();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('SSH accepts saved and prompted passwords without displaying secrets', async () => {
  let server;
  try {
    server = new Server({ hostKeys: [hostKey()] }, (client) => {
      client
        .on('authentication', (context) => {
          if (context.method === 'password' && context.password === 'test-password') context.accept();
          else context.reject(['password']);
        })
        .on('ready', () =>
          client.on('session', (accept) => {
            const session = accept();
            session.on('pty', (acceptPty) => acceptPty());
            session.on('shell', (acceptShell) => acceptShell().write('PASSWORD_LOGIN_OK\r\n'));
          })
        );
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    for (const saved of [true, false]) {
      const events = [],
        authenticated = [];
      let prompts = 0;
      const store = {
        password: async () => (saved ? 'test-password' : null),
        hostKeys: {},
        trustHost(endpoint, hash) {
          this.hostKeys[endpoint] = hash;
        }
      };
      const sessions = new SessionManager(
        store,
        (_channel, data) => events.push(data),
        async () => true,
        async () => {
          prompts++;
          return 'test-password';
        },
        async (_id, password) => {
          authenticated.push(password);
        }
      );
      try {
        const opened = await sessions.open({
          id: 'd5da876e-b921-411e-89c1-adb85233b641',
          kind: 'ssh',
          host: '127.0.0.1',
          port: server.address().port,
          username: 'alice',
          identityFile: ''
        });
        sessions.ready(opened.id);
        await waitFor(
          () =>
            events.some(
              (event) => event.event === 'data' && String(Buffer.from(event.value)).includes('PASSWORD_LOGIN_OK')
            ),
          'password login'
        );
        assert.equal(prompts, saved ? 0 : 1);
        assert.deepEqual(authenticated, saved ? [] : ['test-password']);
        assert.equal(
          events.some((event) => event.event === 'data' && String(Buffer.from(event.value)).includes('test-password')),
          false
        );
      } finally {
        sessions.closeAll();
      }
    }
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
  }
});

test('rejected SSH passwords never trigger a save offer', async () => {
  let server;
  try {
    server = new Server({ hostKeys: [hostKey()] }, (client) => {
      client.on('authentication', (context) => context.reject(['password']));
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const events = [],
      authenticated = [];
    const store = {
      password: async () => null,
      hostKeys: {},
      trustHost(endpoint, hash) {
        this.hostKeys[endpoint] = hash;
      }
    };
    const sessions = new SessionManager(
      store,
      (_channel, data) => events.push(data),
      async () => true,
      async () => 'wrong-password',
      async (_id, password) => {
        authenticated.push(password);
      }
    );
    try {
      const opened = await sessions.open({
        id: 'd5da876e-b921-411e-89c1-adb85233b641',
        kind: 'ssh',
        host: '127.0.0.1',
        port: server.address().port,
        username: 'alice',
        identityFile: ''
      });
      sessions.ready(opened.id);
      await waitFor(
        () => events.some((event) => event.event === 'status' && event.value === 'Connection failed'),
        'SSH authentication failure'
      );
      assert.deepEqual(authenticated, []);
    } finally {
      sessions.closeAll();
    }
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
  }
});

test('a changed SSH host key re-prompts the user and re-trusts on acceptance', async () => {
  let server;
  try {
    server = new Server({ hostKeys: [hostKey()] }, (client) => {
      client
        .on('error', () => { })
        .on('authentication', (context) => context.accept())
        .on('ready', () =>
          client.on('session', (accept) => {
            const session = accept();
            session.on('pty', (acceptPty) => acceptPty());
            session.on('shell', (acceptShell) => acceptShell().write('KEY_CHANGED_OK\r\n'));
          })
        );
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const endpoint = `127.0.0.1:${port}`;
    const connection = { kind: 'ssh' as const, host: '127.0.0.1', port, username: 'alice', identityFile: '' };
    // A stale fingerprint in the store simulates a server whose host key changed.
    const store = {
      password: async () => null,
      hostKeys: { [endpoint]: 'fffffffffffffffffffffffffffffffffffffffffff' },
      trustHost(key, hash) {
        this.hostKeys[key] = hash;
      }
    };
    const prompts = [];
    const events = [];
    const sessions = new SessionManager(
      store,
      (_channel, data) => events.push(data),
      async (_host, _port, fingerprint, changed) => {
        prompts.push({ fingerprint, changed });
        return true;
      },
      async () => ''
    );
    try {
      const opened = await sessions.open(connection);
      sessions.ready(opened.id);
      await waitFor(() => prompts.length === 1, 'host key prompt');
      assert.equal(prompts[0].changed, true, 'changed host key must flag the prompt');
      assert.match(prompts[0].fingerprint, /^SHA256:/);
      await waitFor(
        () =>
          events.some(
            (event) => event.event === 'data' && String(Buffer.from(event.value)).includes('KEY_CHANGED_OK')
          ),
        'shell output after re-trust'
      );
      assert.notEqual(store.hostKeys[endpoint], 'fffffffffffffffffffffffffffffffffffffffffff');
      sessions.close(opened.id);
    } finally {
      sessions.closeAll();
    }
    // Declining the changed key must deny the connection and keep the old fingerprint.
    const deniedEvents = [];
    const deniedStore = {
      password: async () => null,
      hostKeys: { [endpoint]: 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee' },
      trustHost() { }
    };
    const denied = new SessionManager(
      deniedStore,
      (_channel, data) => deniedEvents.push(data),
      async () => false,
      async () => ''
    );
    try {
      const opened = await denied.open(connection);
      denied.ready(opened.id);
      await waitFor(
        () =>
          deniedEvents.some(
            (event) => event.event === 'data' && String(event.value).includes('Host denied (verification failed)')
          ),
        'host key denial'
      );
      assert.equal(deniedStore.hostKeys[endpoint], 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee');
    } finally {
      denied.closeAll();
    }
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
  }
});

test('SFTP uploads and downloads use pipelined transfers with byte progress', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'uterminal-transfer-'));
  const events = [];
  const remote = new Map<string, Buffer>();
  const sftp = {
    lstat(remotePath, callback) {
      if (remote.has(remotePath)) callback(null, { mode: 0o100644 });
      else callback(Object.assign(new Error('No such file'), { code: 2 }));
    },
    stat(remotePath, callback) {
      if (remote.has(remotePath)) callback(null, { size: remote.get(remotePath).length });
      else callback(Object.assign(new Error('No such file'), { code: 2 }));
    },
    fastPut(local, remotePath, options, callback) {
      assert.equal(options.concurrency, 32);
      assert.equal(options.mode, remote.has('/remote/upload.txt') ? 0o644 : 0o600);
      const bytes = fs.readFileSync(local);
      remote.set(remotePath, bytes);
      options.step(bytes.length, bytes.length, bytes.length);
      callback(null);
    },
    fastGet(remotePath, local, options, callback) {
      assert.equal(options.concurrency, 32);
      const bytes = remote.get(remotePath);
      fs.writeFileSync(local, bytes);
      options.step(bytes.length, bytes.length, bytes.length);
      callback(null);
    },
    rename(before, after, callback) {
      if (remote.has(after)) return callback(new Error('File exists'));
      remote.set(after, remote.get(before));
      remote.delete(before);
      callback(null);
    },
    unlink(remotePath, callback) {
      remote.delete(remotePath);
      callback(null);
    }
  };
  const sessions = new SessionManager(
    { password: async () => null, hostKeys: {}, trustHost() { } },
    (_channel, event) => events.push(event),
    async () => true,
    async () => ''
  );
  sessions.active.set('transfer', {
    id: 'transfer', kind: 'ssh', connection: { kind: 'ssh' }, transport: null,
    stream: {}, sftp, closed: false, transfer: null, cols: 80, rows: 24, uiReady: true, pending: []
  });
  sessions.list = async () => ({ path: '/remote', files: [] });
  try {
    const local = path.join(root, 'upload.txt');
    const content = Buffer.from('pipelined SFTP transfer');
    fs.writeFileSync(local, content);
    await sessions.upload('transfer', '/remote', [local]);
    assert.deepEqual(remote.get('/remote/upload.txt'), content);
    fs.writeFileSync(local, 'replacement content');
    await sessions.upload('transfer', '/remote', [local]);
    assert.equal(remote.get('/remote/upload.txt').toString(), 'replacement content');
    assert.deepEqual([...remote.keys()], ['/remote/upload.txt']);
    const downloaded = path.join(root, 'downloaded.txt');
    await sessions.downloadTo('transfer', '/remote/upload.txt', downloaded);
    assert.equal(fs.readFileSync(downloaded, 'utf8'), 'replacement content');
    const progress = events.filter((event) => event.event === 'progress').map((event) => event.value);
    for (const direction of ['upload', 'download']) {
      assert.ok(progress.some((event) => event.direction === direction && event.done === 0));
      const expected = direction === 'upload' ? content.length : Buffer.byteLength('replacement content');
      assert.ok(progress.some((event) => event.direction === direction && event.done === expected));
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a failed overwrite without POSIX rename does not create a backup', async () => {
  const remote = new Map([
    ['/remote/file.txt', 'original'],
    ['/remote/.uterminal-upload.part', 'replacement']
  ]);
  const sftp = {
    unlink(remotePath, callback) {
      remote.delete(remotePath);
      callback(null);
    },
    rename(before, after, callback) {
      if (before === '/remote/.uterminal-upload.part') return callback(new Error('Upload rename failed'));
      remote.set(after, remote.get(before));
      remote.delete(before);
      callback(null);
    }
  };
  const sessions = new SessionManager(
    { password: async () => null, hostKeys: {}, trustHost() { } },
    () => { }, async () => true, async () => ''
  );
  await assert.rejects(
    sessions.commitUpload(sftp, '/remote/.uterminal-upload.part', '/remote/file.txt', true),
    /Upload rename failed/
  );
  assert.equal(remote.has('/remote/file.txt'), false);
  assert.equal(remote.get('/remote/.uterminal-upload.part'), 'replacement');
  assert.equal([...remote.keys()].some((key) => key.endsWith('.bak')), false);
});

test('OpenSSH POSIX rename atomically replaces an existing remote file', async () => {
  const remote = new Map([
    ['/remote/file.txt', 'original'],
    ['/remote/.uterminal-upload.part', 'replacement']
  ]);
  const sftp = {
    ext_openssh_rename(before, after, callback) {
      remote.set(after, remote.get(before));
      remote.delete(before);
      callback(null);
    },
    rename() { throw new Error('Standard rename must not be used'); }
  };
  const sessions = new SessionManager(
    { password: async () => null, hostKeys: {}, trustHost() { } },
    () => { }, async () => true, async () => ''
  );
  await sessions.commitUpload(sftp, '/remote/.uterminal-upload.part', '/remote/file.txt', true);
  assert.deepEqual([...remote.entries()], [['/remote/file.txt', 'replacement']]);
});

test('canceling a pipelined SFTP download closes its channel and removes the partial file', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'uterminal-transfer-'));
  let started: () => void;
  const inProgress = new Promise<void>((resolve) => { started = resolve; });
  let closed = false;
  const sftp = {
    stat(_remote, callback) { callback(null, { size: 100 }); },
    fastGet(_remote, local, _options, _callback) {
      fs.writeFileSync(local, 'partial');
      started();
    },
    end() { closed = true; }
  };
  const sessions = new SessionManager(
    { password: async () => null, hostKeys: {}, trustHost() { } },
    () => { }, async () => true, async () => ''
  );
  sessions.active.set('transfer', {
    id: 'transfer', kind: 'ssh', connection: { kind: 'ssh' }, transport: null,
    stream: {}, sftp, closed: false, transfer: null, cols: 80, rows: 24, uiReady: true, pending: []
  });
  try {
    const destination = path.join(root, 'downloaded.txt');
    const transfer = sessions.downloadTo('transfer', '/remote/file.txt', destination);
    await inProgress;
    sessions.cancelTransfer('transfer');
    await assert.rejects(transfer, /File transfer canceled/);
    assert.equal(closed, true);
    assert.deepEqual(fs.readdirSync(root), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('SFTP is advertised only when the SSH server accepts the subsystem', async () => {
  const events = [];
  const sessions = new SessionManager(
    { password: async () => null, hostKeys: {}, trustHost() { } },
    (_channel, event) => events.push(event), async () => true, async () => ''
  );
  for (const supported of [true, false]) {
    const id = supported ? 'supported' : 'unsupported';
    const item: any = {
      id, kind: 'ssh', connection: { kind: 'ssh' },
      transport: {
        sftp(callback) {
          if (supported) callback(null, {});
          else callback(new Error('SFTP subsystem unavailable'));
        }
      },
      stream: {}, sftp: null, closed: false, transfer: null,
      cols: 80, rows: 24, uiReady: true, pending: []
    };
    sessions.active.set(id, item);
    await sessions.probeSftp(item);
    assert.deepEqual(events.at(-1), { id, event: 'sftp', value: supported });
  }
});

test('SFTP lists directory symlinks as folders and keeps broken links visible', async () => {
  const sftp = {
    realpath(remotePath, callback) {
      callback(null, remotePath === '/remote/link-dir' ? '/remote/real-dir' : remotePath);
    },
    readdir(remotePath, callback) {
      callback(null, remotePath === '/remote/real-dir' ? [] : [
        { filename: 'link-dir', attrs: { mode: 0o120777, size: 8, mtime: new Date(1700000000000) } },
        { filename: 'link-file', attrs: { mode: 0o120777, size: 9, mtime: new Date(1700000001000) } },
        { filename: 'broken-link', attrs: { mode: 0o120777, size: 11 } }
      ]);
    },
    stat(remotePath, callback) {
      if (remotePath === '/remote/link-dir') callback(null, { mode: 0o040755, size: 0, mtime: new Date(1700000002000) });
      else if (remotePath === '/remote/link-file') callback(null, { mode: 0o100644, size: 42, mtime: new Date(1700000003000) });
      else callback(new Error('No such file'));
    }
  };
  const sessions = new SessionManager(
    { password: async () => null, hostKeys: {}, trustHost() { } },
    () => { }, async () => true, async () => ''
  );
  sessions.active.set('symlinks', {
    id: 'symlinks', kind: 'ssh', connection: { kind: 'ssh' }, transport: null,
    stream: {}, sftp, closed: false, transfer: null, cols: 80, rows: 24, uiReady: true, pending: []
  });
  const listing = await sessions.list('symlinks', '/remote');
  assert.deepEqual(listing.files.map(({ name, isDirectory, isSymlink }) => [name, isDirectory, isSymlink]), [
    ['link-dir', true, true],
    ['broken-link', false, true],
    ['link-file', false, true]
  ]);
  assert.equal(listing.files.find(({ name }) => name === 'link-file')?.size, 42);
  assert.equal(listing.files.find(({ name }) => name === 'link-file')?.mtime, 1700000003000);
  assert.equal(listing.files.find(({ name }) => name === 'broken-link')?.mtime, undefined);
  assert.equal((await sessions.list('symlinks', listing.files[0].path)).path, '/remote/real-dir');
});
