import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { dialog } from 'electron';
import { Client, type ConnectConfig } from 'ssh2';
import { SerialPort } from 'serialport';
import { TelnetCodec } from './telnet';
import type { BrowserWindow } from 'electron';
import type { ConnectionInput, ConnectionKind } from '../shared/models';
import type { SessionInfo, TelnetLaunch } from '../shared/ipc';

type SessionConnection = ConnectionInput & { kind: ConnectionKind };
interface SessionCredentialStore {
  password(connectionId: string): Promise<string | null>;
  hostKeys: Record<string, string>;
  trustHost(endpoint: string, fingerprint: string): void;
}
interface SessionItem {
  id: string;
  connection: SessionConnection;
  kind: ConnectionKind;
  transport: any;
  stream: any;
  sftp: any;
  codec?: TelnetCodec;
  closed: boolean;
  handshakeTimer?: ReturnType<typeof setTimeout>;
  transfer: AbortController | null;
  cols: number;
  rows: number;
  uiReady: boolean;
  pending: Array<{ id: string; event: string; value: any }>;
}
const call = <T = any>(object: any, method: string, ...args: any[]) =>
  new Promise<T>((resolve, reject) =>
    object[method](...args, (error: Error | null, value: T) => (error ? reject(error) : resolve(value)))
  );
const message = (error: any) => error?.message || String(error);

export class SessionManager {
  store: SessionCredentialStore;
  send: (channel: string, value: any) => void;
  confirmHost: (host: string, port: number, fingerprint: string, changed: boolean) => Promise<boolean>;
  requestAuth: (sessionId: string, prompt: string) => Promise<string>;
  onAuthenticatedPassword: (connectionId: string, password: string) => Promise<void>;
  active: Map<string, SessionItem>;
  constructor(
    store: SessionCredentialStore,
    send: (channel: string, value: any) => void,
    confirmHost: (host: string, port: number, fingerprint: string, changed: boolean) => Promise<boolean>,
    requestAuth: (sessionId: string, prompt: string) => Promise<string>,
    onAuthenticatedPassword: (connectionId: string, password: string) => Promise<void> = async () => { }
  ) {
    this.store = store;
    this.send = send;
    this.confirmHost = confirmHost;
    this.requestAuth = requestAuth;
    this.onAuthenticatedPassword = onAuthenticatedPassword;
    this.active = new Map();
  }
  emit(id: string, event: string, value: any) {
    const item = this.active.get(id);
    if (item && !item.uiReady) {
      item.pending.push({ id, event, value });
      return;
    }
    this.send('session:event', { id, event, value });
  }
  get(id: string) {
    const session = this.active.get(id);
    if (!session) throw new Error('Session is closed');
    return session;
  }
  async open(connection: SessionConnection, consoleLaunch?: TelnetLaunch): Promise<SessionInfo> {
    const id = randomUUID();
    const item: SessionItem = {
      id,
      connection,
      kind: connection.kind,
      transport: null,
      stream: null,
      sftp: null,
      closed: false,
      transfer: null,
      cols: 80,
      rows: 24,
      uiReady: false,
      pending: []
    };
    this.active.set(id, item);
    queueMicrotask(() => this.start(item).catch((error) => this.fail(item, error)));
    return {
      id,
      connectionId: connection.id || null,
      title: connection.name || connection.host || connection.device || '',
      launch: consoleLaunch ?? (connection.id ? { type: 'connection', connectionId: connection.id } : null),
      kind: connection.kind
    };
  }
  fail(item: SessionItem, error: unknown) {
    if (item.closed) return;
    this.emit(item.id, 'data', `\r\nConnection failed: ${message(error)}\r\n`);
    this.close(item.id, 'Connection failed');
  }
  finish(item: SessionItem, status = 'Disconnected') {
    if (item.closed) return;
    item.closed = true;
    clearTimeout(item.handshakeTimer);
    item.handshakeTimer = undefined;
    if (item.transfer) item.transfer.abort();
    this.emit(item.id, 'status', status);
    if (item.uiReady) this.active.delete(item.id);
  }
  ready(id: string) {
    const item = this.active.get(id);
    if (!item) return;
    item.uiReady = true;
    for (const event of item.pending) this.send('session:event', event);
    item.pending.length = 0;
    if (item.closed) this.active.delete(id);
  }
  async start(item: SessionItem) {
    if (item.closed) return;
    switch (item.kind) {
      case 'ssh':
        return this.startSSH(item);
      case 'telnet':
        return this.startTelnet(item);
      case 'serial':
        return this.startSerial(item);
      default:
        throw new Error('Invalid connection type');
    }
  }
  async startSSH(item: SessionItem) {
    const connection = item.connection;
    let password = connection.id ? await this.store.password(connection.id) : null;
    let passwordFromPrompt = false;
    let promptedPassword: string | null = null;
    let promptedAttempt = false;
    const privateKey = connection.identityFile
      ? fs.readFileSync(connection.identityFile.replace(/^~(?=[\\/])/, os.homedir()))
      : null;
    const agent = process.env.SSH_AUTH_SOCK || undefined;
    if (item.closed) return;
    const client = new Client();
    item.transport = client;
    const stopHandshakeTimer = () => {
      clearTimeout(item.handshakeTimer);
      item.handshakeTimer = undefined;
    };
    let authenticated = false;
    const startHandshakeTimer = () => {
      stopHandshakeTimer();
      if (item.closed || authenticated) return;
      item.handshakeTimer = setTimeout(() => {
        this.fail(item, new Error('Timed out while waiting for handshake'));
        client.destroy();
      }, 15000);
    };
    const endpoint = `${connection.host}:${connection.port}`;
    const username = connection.username || os.userInfo().username;
    const authSteps: any[] = [
      { type: 'none', username },
      ...(privateKey ? [{ type: 'publickey', username, key: privateKey }] : []),
      ...(agent ? [{ type: 'agent', username, agent }] : []),
      ...(password ? [{ type: 'password', username, password }] : []),
      { type: 'prompt-password' },
      { type: 'keyboard-interactive', username }
    ];
    let keyboardTries = 0;
    client.on('ready', () => {
      authenticated = true;
      stopHandshakeTimer();
      if (item.closed) return;
      if (promptedPassword && connection.id) {
        const accepted = promptedPassword;
        promptedPassword = null;
        void this.onAuthenticatedPassword(connection.id, accepted).catch((error) => {
          this.emit(item.id, 'data', `\r\nFailed to save SSH password: ${message(error)}\r\n`);
        });
      }
      password = null;
      client.shell({ term: 'xterm-256color', cols: item.cols, rows: item.rows }, (error, stream) => {
        if (error) return this.fail(item, error);
        if (item.closed) {
          stream.destroy();
          return;
        }
        item.stream = stream;
        stream.on('data', (bytes) => this.emit(item.id, 'data', Uint8Array.from(bytes)));
        stream.stderr.on('data', (bytes) => this.emit(item.id, 'data', Uint8Array.from(bytes)));
        // This session owns an interactive shell: EOF ends the terminal session.
        stream.on('end', () => this.close(item.id));
        stream.on('close', () => this.close(item.id));
        stream.on('error', (error) => this.fail(item, error));
        this.emit(item.id, 'status', 'Connected');
        void this.probeSftp(item);
      });
    });
    client.on('keyboard-interactive', async (_name, _instructions, _language, prompts, finish) => {
      try {
        const answers = [];
        for (const prompt of prompts) {
          if (password && keyboardTries++ === 0 && /password/i.test(prompt.prompt)) {
            answers.push(password);
            if (passwordFromPrompt) {
              promptedPassword = password;
              promptedAttempt = true;
            }
          } else {
            const answer = await this.requestAuth(item.id, prompt.prompt || 'SSH authentication');
            answers.push(answer);
            if (answer && /password/i.test(prompt.prompt)) {
              promptedPassword = answer;
              promptedAttempt = true;
            }
          }
        }
        finish(answers);
      } catch {
        finish([]);
      }
    });
    client.on('error', (error) => {
      stopHandshakeTimer();
      this.fail(item, error);
    });
    // A remote FIN ends the readable side before the socket fully closes.
    client.on('end', () => this.close(item.id));
    client.on('close', () => this.finish(item));
    const config: ConnectConfig = {
      host: connection.host,
      port: connection.port,
      username,
      tryKeyboard: true,
      authHandler: (methodsLeft, partialSuccess, callback: any) => {
        if (promptedAttempt && !partialSuccess) promptedPassword = null;
        promptedAttempt = false;
        while (authSteps.length) {
          const next = authSteps.shift();
          const method = (next.type === 'prompt-password' ? 'password' : next.type) as any;
          if (methodsLeft && !methodsLeft.includes(method)) continue;
          if (next.type === 'prompt-password') {
            this.requestAuth(item.id, 'SSH password')
              .then((answer) => {
                if (!answer || item.closed) callback(false);
                else {
                  password = answer;
                  passwordFromPrompt = true;
                  promptedPassword = answer;
                  promptedAttempt = true;
                  callback({ type: 'password', username, password: answer });
                }
              })
              .catch(() => callback(false));
            return;
          }
          callback(next);
          return;
        }
        callback(false);
      },
      // Use a pausable timer: time spent verifying a fingerprint is not network time.
      readyTimeout: 0,
      keepaliveInterval: 30000,
      keepaliveCountMax: 3,
      hostHash: 'sha256',
      hostVerifier: (fingerprint, done) => {
        if (item.closed) return;
        const known = this.store.hostKeys[endpoint];
        if (known === fingerprint) {
          done(true);
          return;
        }
        // First connection or a changed host key: ask the user before trusting.
        const changed = Boolean(known);
        const label = `SHA256:${Buffer.from(fingerprint, 'hex').toString('base64').replace(/=+$/, '')}`;
        stopHandshakeTimer();
        Promise.resolve()
          .then(() => item.closed ? false : this.confirmHost(connection.host, connection.port, label, changed))
          .then((accepted) => {
            if (item.closed) return;
            const current = this.store.hostKeys[endpoint];
            // Do not overwrite a different trust decision made while this dialog was open.
            if (current !== known && current !== fingerprint) accepted = false;
            if (accepted && current !== fingerprint) this.store.trustHost(endpoint, fingerprint);
            startHandshakeTimer();
            done(accepted);
          })
          .catch(() => {
            if (item.closed) return;
            startHandshakeTimer();
            done(false);
          });
      }
    };
    startHandshakeTimer();
    try {
      client.connect(config);
    } catch (error) {
      stopHandshakeTimer();
      throw error;
    }
  }
  startTelnet(item: SessionItem) {
    const codec = new TelnetCodec();
    item.codec = codec;
    const socket = net.createConnection({ host: item.connection.host, port: item.connection.port });
    item.transport = socket;
    socket.setTimeout(15000);
    socket.on('connect', () => {
      if (item.closed) {
        socket.destroy();
        return;
      }
      socket.setTimeout(0);
      // OS-level TCP keepalive: detects silent drops (unplugged cable, dead peer)
      // by making the kernel report an error when probes go unanswered.
      socket.setKeepAlive(true, 10000);
      // IAC NOP every 30s keeps NAT/firewall session state alive on idle links.
      const keepalive = setInterval(() => {
        if (!item.closed && socket.writable) socket.write(Buffer.from([255, 241]));
      }, 30000);
      socket.once('close', () => clearInterval(keepalive));
      this.emit(item.id, 'status', 'Connected');
    });
    socket.on('data', (bytes) => {
      const { display, reply } = codec.receive(Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes));
      if (reply.length) socket.write(reply);
      if (display.length) this.emit(item.id, 'data', Uint8Array.from(display));
    });
    socket.on('timeout', () => this.fail(item, new Error('Connection timed out')));
    socket.on('error', (error) => this.fail(item, error));
    socket.on('close', () => this.finish(item));
  }
  startSerial(item: SessionItem) {
    const c = item.connection;
    const port = new SerialPort({
      path: c.device,
      baudRate: c.baud,
      dataBits: c.dataBits,
      stopBits: c.stopBits,
      parity: c.parity,
      rtscts: c.flowControl === 'hardware',
      xon: c.flowControl === 'software',
      xoff: c.flowControl === 'software'
    });
    item.transport = port;
    port.on('open', () => {
      if (item.closed) {
        port.close();
        return;
      }
      this.emit(item.id, 'status', 'Connected');
    });
    port.on('data', (bytes) => this.emit(item.id, 'data', Uint8Array.from(bytes)));
    port.on('error', (error) => this.fail(item, error));
    port.on('close', () => this.finish(item));
  }
  input(id: string, data: string) {
    const item = this.get(id);
    if (item.closed) return;
    if (typeof data !== 'string' || data.length > 65536) return;
    if (item.kind === 'ssh') item.stream?.write(data);
    else if (item.kind === 'telnet' && item.transport?.writable) {
      item.transport.write(item.codec.encode(Buffer.from(data)));
      if (!item.codec.remoteEcho) this.emit(id, 'data', data);
    } else if (item.kind === 'serial') item.transport?.write(data);
  }
  resize(id: string, cols: number, rows: number) {
    const item = this.get(id);
    if (item.closed) return;
    if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 20 || rows < 5 || cols > 500 || rows > 200) return;
    item.cols = cols;
    item.rows = rows;
    if (item.kind === 'ssh') item.stream?.setWindow(rows, cols, 0, 0);
    else if (item.kind === 'telnet') {
      item.codec.columns = cols;
      item.codec.rows = rows;
      const bytes = item.codec.windowSize();
      if (bytes.length) item.transport?.write(bytes);
    }
  }
  close(id: string, status = 'Disconnected') {
    const item = this.active.get(id);
    if (!item || item.closed) return;
    this.finish(item, status);
    if (item.kind === 'ssh') item.transport?.end();
    else if (item.kind === 'telnet') item.transport?.destroy();
    else if (item.kind === 'serial') {
      if (item.transport?.isOpen) item.transport.close();
    }
  }
  closeAll() {
    for (const id of [...this.active.keys()]) this.close(id);
    this.active.clear();
  }
  discard(id: string) {
    try { this.close(id); } finally { this.active.delete(id); }
  }
  async sftp(item: SessionItem) {
    if (item.kind !== 'ssh' || item.closed) throw new Error('SFTP requires an active SSH session');
    if (item.sftp) return item.sftp;
    if (!item.stream) throw new Error('Complete SSH login first');
    item.sftp = await call(item.transport, 'sftp');
    return item.sftp;
  }
  async probeSftp(item: SessionItem) {
    try {
      await this.sftp(item);
      if (!item.closed) this.emit(item.id, 'sftp', true);
    } catch {
      if (!item.closed) this.emit(item.id, 'sftp', false);
    }
  }
  async list(id: string, remotePath = '.') {
    const item = this.get(id),
      sftp = await this.sftp(item);
    const canonical = await call(sftp, 'realpath', remotePath || '.');
    const entries = await call(sftp, 'readdir', canonical);
    const files = await Promise.all(entries
      .filter(
        (entry) =>
          entry.filename !== '.' &&
          entry.filename !== '..' &&
          !entry.filename.includes('/') &&
          !entry.filename.includes('\0')
      )
      .map(async (entry) => {
        const remoteFilePath = path.posix.join(canonical, entry.filename);
        const isSymlink = (entry.attrs.mode & 0o170000) === 0o120000;
        let attrs = entry.attrs;
        if (isSymlink) {
          try {
            attrs = await call(sftp, 'stat', remoteFilePath);
          } catch { /* Keep broken symlinks visible. */ }
        }
        return {
          name: entry.filename,
          path: remoteFilePath,
          isDirectory: Boolean(attrs.mode & 0o040000),
          isSymlink,
          size: attrs.size || 0,
          mtime: attrs.mtime instanceof Date ? attrs.mtime.getTime() : undefined
        };
      }));
    files.sort((a, b) => Number(b.isDirectory) - Number(a.isDirectory) || a.name.localeCompare(b.name));
    return { path: canonical, files };
  }
  async mkdir(id: string, remotePath: string) {
    const item = this.get(id),
      sftp = await this.sftp(item);
    if (typeof remotePath !== 'string' || !remotePath.startsWith('/') || remotePath.includes('\0'))
      throw new Error('Invalid remote path');
    await call(sftp, 'mkdir', remotePath);
  }
  async deleteRemote(id: string, remotePath: string) {
    const item = this.get(id),
      sftp = await this.sftp(item);
    if (
      typeof remotePath !== 'string' ||
      !remotePath.startsWith('/') ||
      remotePath === '/' ||
      remotePath.includes('\0')
    )
      throw new Error('Invalid remote path');
    const attrs = await call(sftp, 'lstat', remotePath);
    if ((attrs.mode & 0o170000) === 0o040000) await call(sftp, 'rmdir', remotePath);
    else await call(sftp, 'unlink', remotePath);
  }
  beginTransfer(item: SessionItem) {
    if (item.transfer) throw new Error('A file transfer is already in progress for this session');
    if (item.closed) throw new Error('SSH session is closed');
    const controller = new AbortController();
    item.transfer = controller;
    return controller;
  }
  async fastTransfer(item: SessionItem, sftp: any, method: 'fastPut' | 'fastGet', source: string, target: string, options: any) {
    const controller = item.transfer!;
    await new Promise<void>((resolve, reject) => {
      const abort = () => {
        if (item.sftp === sftp) item.sftp = null;
        sftp.end();
        reject(new Error('File transfer canceled'));
      };
      controller.signal.addEventListener('abort', abort, { once: true });
      if (controller.signal.aborted) return abort();
      sftp[method](source, target, options, (error: Error | null) => {
        controller.signal.removeEventListener('abort', abort);
        if (controller.signal.aborted) reject(new Error('File transfer canceled'));
        else if (error) reject(error);
        else resolve();
      });
    });
  }
  async commitUpload(sftp: any, temporary: string, target: string, exists: boolean) {
    if (!exists) {
      await call(sftp, 'rename', temporary, target);
      return;
    }
    if (typeof sftp.ext_openssh_rename === 'function') {
      try {
        await call(sftp, 'ext_openssh_rename', temporary, target);
        return;
      } catch (error) {
        if (error.code !== 8 && !/does not support this extended request|not supported/i.test(message(error)))
          throw error;
      }
    }
    // Standard SFTP rename may refuse to replace a destination; remove it first.
    await call(sftp, 'unlink', target);
    await call(sftp, 'rename', temporary, target);
  }
  async upload(id: string, directory: string, paths: string[]) {
    const item = this.get(id);
    if (
      typeof directory !== 'string' ||
      !directory.startsWith('/') ||
      directory.includes('\0') ||
      !Array.isArray(paths) ||
      !paths.length ||
      paths.length > 100
    )
      throw new Error('Invalid upload parameters');
    const controller = this.beginTransfer(item);
    try {
      const sftp = await this.sftp(item);
      for (const local of paths) {
        if (controller.signal.aborted || item.closed) throw new Error('File transfer canceled');
        if (typeof local !== 'string' || !path.isAbsolute(local) || !fs.statSync(local).isFile())
          throw new Error('Drop a regular file');
        const target = path.posix.join(directory, path.basename(local));
        let exists = false;
        let mode = 0o600;
        try {
          const attrs = await call(sftp, 'lstat', target);
          if ((attrs.mode & 0o170000) !== 0o100000) throw new Error('Cannot overwrite a non-regular remote file');
          exists = true;
          mode = attrs.mode & 0o777;
        } catch (error) {
          if (error.code !== 2 && !/No such file|not found|ENOENT/i.test(message(error))) throw error;
        }
        const temporary = path.posix.join(directory, `.uterminal-${randomUUID()}.part`);
        try {
          const total = fs.statSync(local).size;
          const name = path.basename(local);
          let lastUpdate = 0;
          const progress = (done: number, force = false) => {
            if (!force && Date.now() - lastUpdate < 100) return;
            lastUpdate = Date.now();
            this.emit(id, 'progress', { direction: 'upload', name, done, total });
          };
          progress(0, true);
          await this.fastTransfer(item, sftp, 'fastPut', local, temporary, {
            concurrency: 32,
            chunkSize: 32768,
            mode,
            step: (done: number) => progress(done)
          });
          if (controller.signal.aborted || item.closed) throw new Error('File transfer canceled');
          await this.commitUpload(sftp, temporary, target, exists);
          progress(total, true);
        } catch (error) {
          try {
            await call(item.sftp || (await this.sftp(item)), 'unlink', temporary);
          } catch { }
          throw error;
        }
      }
      return this.list(id, directory);
    } finally {
      item.transfer = null;
    }
  }
  async download(id: string, remotePath: string, window: BrowserWindow) {
    if (typeof remotePath !== 'string' || !remotePath.startsWith('/') || remotePath.includes('\0'))
      throw new Error('Invalid remote path');
    const result = await dialog.showSaveDialog(window, { defaultPath: path.basename(remotePath) });
    if (result.canceled || !result.filePath) return null;
    return this.downloadTo(id, remotePath, result.filePath);
  }
  async downloadTo(id: string, remotePath: string, localPath: string) {
    const item = this.get(id);
    if (
      typeof remotePath !== 'string' ||
      !remotePath.startsWith('/') ||
      remotePath.includes('\0') ||
      typeof localPath !== 'string' ||
      !path.isAbsolute(localPath)
    )
      throw new Error('Invalid download path');
    const temporary = `${localPath}.uterminal-${randomUUID()}.part`;
    const controller = this.beginTransfer(item);
    try {
      const sftp = await this.sftp(item);
      const attrs = await call(sftp, 'stat', remotePath);
      const total = attrs.size || 0;
      const name = path.basename(remotePath);
      let lastUpdate = 0;
      const progress = (done: number, force = false) => {
        if (!force && Date.now() - lastUpdate < 100) return;
        lastUpdate = Date.now();
        this.emit(id, 'progress', { direction: 'download', name, done, total });
      };
      progress(0, true);
      await this.fastTransfer(item, sftp, 'fastGet', remotePath, temporary, {
        concurrency: 32,
        chunkSize: 32768,
        mode: 0o600,
        step: (done: number) => progress(done)
      });
      if (controller.signal.aborted || item.closed) throw new Error('File transfer canceled');
      fs.renameSync(temporary, localPath);
      progress(total, true);
      return localPath;
    } finally {
      item.transfer = null;
      try {
        fs.unlinkSync(temporary);
      } catch { }
    }
  }
  cancelTransfer(id: string) {
    this.get(id).transfer?.abort();
  }
}
