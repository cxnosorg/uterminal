import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ApplicationStore,
  migrateLegacy,
  normalizeConnection,
  validSerialDevice
} from '../electron/application-store';
import { TERMINAL_COLOR_SCHEMES, TERMINAL_PALETTES } from '../shared/models';
import { resolveTerminalTheme } from '../ui/terminal-color-schemes';
import { sortConnections } from '../ui/connection-sort';
import type { UiConnection } from '../shared/ipc';
import { TelnetCodec } from '../electron/telnet';
import { preferMacCalloutDevices } from '../electron/serial-devices';
import { isTrustedDocument, validSessionId, validTerminalInput, validTerminalSize } from '../electron/ipc-security';
import { parseConsoleLaunch } from '../electron/console-launch';
const temporary = () => fs.mkdtempSync(path.join(os.tmpdir(), 'uterminal-test-'));

test('GNS3 launch arguments preserve the node title and validate the connection target', () => {
  const argv = ['C:\\Program Files\\UTerminal\\UTerminal.exe', '--telnet', '2001:db8::1', '5001'];
  const console = { type: 'telnet', host: '2001:db8::1', port: 5001, title: 'Core Router 华东' };
  assert.deepEqual(parseConsoleLaunch([...argv, '--title=Core Router 华东', '--project-id=p1', '--node-id=n1']), {
    ...console, projectId: 'p1', nodeId: 'n1'
  });
  assert.deepEqual(parseConsoleLaunch([...argv, '--title=Core Router 华东', '--project-id=%i', '--node-id=%n']), console);
  assert.equal(parseConsoleLaunch(['uterminal', '--telnet', '--flag', '5001']), undefined);
  for (const port of ['0', '65536', '1e3', '23.5', '']) {
    assert.equal(parseConsoleLaunch(['uterminal', '--telnet', 'localhost', port]), undefined);
  }
});

test('Electron IPC only trusts the exact local document and rejects invalid terminal payloads', () => {
  const trusted = 'file:///Applications/UTerminal/renderer-dist/index.html';
  assert.equal(isTrustedDocument(trusted, trusted), true);
  for (const actual of [undefined, '', 'https://example.com', trusted + '.evil', trusted + '?redirect=evil', trusted.replace('index', 'settings'), 'not a URL']) {
    assert.equal(isTrustedDocument(actual, trusted), false);
  }
  assert.equal(isTrustedDocument(trusted, undefined), false);
  assert.equal(validSessionId('session-1'), true);
  for (const id of ['', null, 42, 'a\0b', 'x'.repeat(129)]) assert.equal(validSessionId(id), false);
  assert.equal(validTerminalInput('ls\r'), true);
  assert.equal(validTerminalInput({ text: 'ls' }), false);
  assert.equal(validTerminalInput('x'.repeat(1024 * 1024 + 1)), false);
  assert.equal(validTerminalSize(80, 24), true);
  for (const [cols, rows] of [[0, 24], [80, 0], [80.5, 24], [Infinity, 24], [80, 1001], ['80', 24]]) {
    assert.equal(validTerminalSize(cols, rows), false);
  }
});

test('saved connections sort by type, then displayed name without changing stored order', () => {
  const connection = (id: string, kind: UiConnection['kind'], name: string, host = ''): UiConnection => ({
    ...normalizeConnection({ host: 'example.test' }),
    id,
    kind,
    name,
    host,
    device: kind === 'serial' ? '/dev/tty.test' : '',
    hasPassword: false
  });
  const original = [
    connection('1', 'telnet', 'Alpha'),
    connection('2', 'ssh', 'zebra'),
    connection('3', 'serial', 'Beta'),
    connection('4', 'ssh', 'alpha'),
    connection('5', 'telnet', 'beta'),
    connection('6', 'ssh', '', 'host.example')
  ];
  assert.deepEqual(sortConnections(original).map((item) => item.id), ['4', '6', '2', '1', '5', '3']);
  assert.deepEqual(original.map((item) => item.id), ['1', '2', '3', '4', '5', '6']);
});

test('passwords are stored apart from connection configuration and can be removed', async () => {
  const root = temporary();
  try {
    const store = new ApplicationStore(root, path.join(root, 'no-legacy.json'));
    await store.setupVault('example-master-password', 'example-master-password');
    const connection = await store.save({
      kind: 'ssh',
      host: 'example.test',
      port: 22,
      username: 'alice',
      rememberPassword: true,
      password: 'test-secret'
    });
    assert.equal(await store.password(connection.id), 'test-secret');
    assert.equal(fs.readFileSync(path.join(root, 'connections.json'), 'utf8').includes('test-secret'), false);
    assert.equal(fs.readFileSync(path.join(root, 'credentials.json'), 'utf8').includes('test-secret'), false);
    assert.equal(fs.readFileSync(path.join(root, 'vault.json'), 'utf8').includes('example-master-password'), false);
    assert.equal(store.list()[0].hasPassword, true);
    if (process.platform !== 'win32')
      assert.equal(fs.statSync(path.join(root, 'credentials.json')).mode & 0o777, 0o600);
    store.lockVault();
    await assert.rejects(store.password(connection.id), /Vault is locked/);
    const reopened = new ApplicationStore(root, path.join(root, 'no-legacy.json'));
    await assert.rejects(reopened.unlockVault('incorrect-master-password'), /Incorrect master password/);
    await reopened.unlockVault('example-master-password');
    assert.equal(await reopened.password(connection.id), 'test-secret');
    await reopened.save({ ...connection, rememberPassword: false });
    assert.equal(await reopened.password(connection.id), null);
    reopened.delete(connection.id);
    assert.equal(reopened.list().length, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('duplicated connections retain authentication and independent saved passwords', async () => {
  const root = temporary();
  try {
    const store = new ApplicationStore(root, path.join(root, 'no-legacy.json'));
    await store.setupVault('example-master-password', 'example-master-password');
    const original = await store.save({
      kind: 'ssh', host: 'example.test', username: 'alice', identityFile: '/keys/alice',
      passwordSavePolicy: 'always', rememberPassword: true, password: 'original-secret'
    });
    const draft = {
      ...original, id: undefined, duplicateFromId: original.id, name: 'copy',
      rememberPassword: original.hasPassword, password: ''
    };
    const copy = await store.save(draft);
    assert.notEqual(copy.id, original.id);
    assert.equal(copy.username, original.username);
    assert.equal(copy.identityFile, original.identityFile);
    assert.equal(copy.passwordSavePolicy, 'always');
    assert.equal(copy.hasPassword, true);
    assert.equal(await store.password(copy.id), 'original-secret');
    const override = await store.save({ ...draft, password: 'replacement-secret' });
    assert.equal(await store.password(override.id), 'replacement-secret');
    const without = await store.save({ ...draft, rememberPassword: false });
    assert.equal(await store.password(without.id), null);
    store.delete(original.id);
    const reopened = new ApplicationStore(root, path.join(root, 'no-legacy.json'));
    await reopened.unlockVault('example-master-password');
    assert.equal(await reopened.password(copy.id), 'original-secret');
    const config = fs.readFileSync(path.join(root, 'connections.json'), 'utf8');
    assert.equal(config.includes('duplicateFromId'), false);
    assert.equal(config.includes('original-secret'), false);
    assert.equal(fs.readFileSync(path.join(root, 'credentials.json'), 'utf8').includes('original-secret'), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('successful SSH password can be saved and the save prompt choice persists per connection', async () => {
  const root = temporary();
  try {
    const store = new ApplicationStore(root, path.join(root, 'no-legacy.json'));
    await store.setupVault('example-master-password', 'example-master-password');
    const connection = await store.save({ kind: 'ssh', host: 'example.test' });
    store.setPasswordSavePolicy(connection.id, 'never');
    assert.equal(store.get(connection.id).passwordSavePolicy, 'never');
    await store.saveAuthenticatedPassword(connection.id, 'authenticated-secret', 'always');
    assert.equal(await store.password(connection.id), 'authenticated-secret');
    assert.equal(store.get(connection.id).passwordSavePolicy, 'always');
    await store.save({ ...store.get(connection.id), name: 'renamed' });
    assert.equal(store.get(connection.id).passwordSavePolicy, 'always');
    const reopened = new ApplicationStore(root, path.join(root, 'no-legacy.json'));
    await reopened.unlockVault('example-master-password');
    assert.equal(reopened.get(connection.id).passwordSavePolicy, 'always');
    assert.equal(await reopened.password(connection.id), 'authenticated-secret');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('failed credential writes do not remove a connection from memory', async () => {
  const root = temporary();
  try {
    const store = new ApplicationStore(root, path.join(root, 'no-legacy.json'));
    await store.setupVault('example-master-password', 'example-master-password');
    const connection = await store.save({
      kind: 'ssh',
      host: 'example.test',
      rememberPassword: true,
      password: 'test-secret'
    });
    fs.renameSync(path.join(root, 'credentials.json'), path.join(root, 'credentials.backup'));
    fs.mkdirSync(path.join(root, 'credentials.json'));
    assert.throws(() => store.delete(connection.id));
    assert.equal(store.get(connection.id)?.host, 'example.test');
    assert.equal(await store.password(connection.id), 'test-secret');
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'connections.json'), 'utf8')).length, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('vault rejects weak or mismatched master passwords and tampered ciphertext', async () => {
  const root = temporary();
  try {
    const store = new ApplicationStore(root, path.join(root, 'no-legacy.json'));
    await assert.rejects(store.setupVault('short', 'short'), /8-1024/);
    await assert.rejects(store.setupVault('long-enough', 'different'), /do not match/);
    await store.setupVault('long-enough', 'long-enough');
    const connection = await store.save({
      kind: 'ssh',
      host: 'example.test',
      rememberPassword: true,
      password: 'secret'
    });
    const credentialFile = path.join(root, 'credentials.json');
    const data = JSON.parse(fs.readFileSync(credentialFile, 'utf8'));
    data[connection.id].tag = Buffer.alloc(16).toString('base64');
    fs.writeFileSync(credentialFile, JSON.stringify(data));
    const reopened = new ApplicationStore(root, path.join(root, 'no-legacy.json'));
    await reopened.unlockVault('long-enough');
    await assert.rejects(reopened.password(connection.id), /data is corrupted/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('legacy connections migrate without plaintext passwords', () => {
  const root = temporary(),
    legacy = path.join(root, 'legacy.json'),
    target = path.join(root, 'new');
  try {
    fs.writeFileSync(
      legacy,
      JSON.stringify([
        {
          id: 'f29618ab-d5b5-42d8-86a4-c61c929ce184',
          kind: 'SSH',
          host: 'example.test',
          port: 2222,
          username: 'alice',
          password: 'must-not-migrate'
        }
      ])
    );
    migrateLegacy(target, legacy);
    const store = new ApplicationStore(target, legacy);
    assert.equal(store.list()[0].host, 'example.test');
    assert.equal(store.list()[0].port, 2222);
    assert.equal(store.list()[0].hasPassword, false);
    assert.equal(fs.readFileSync(path.join(target, 'connections.json'), 'utf8').includes('must-not-migrate'), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('existing default groups are displayed in English without changing custom groups', () => {
  const root = temporary();
  try {
    fs.writeFileSync(
      path.join(root, 'connections.json'),
      JSON.stringify([
        {
          id: 'f29618ab-d5b5-42d8-86a4-c61c929ce184',
          kind: 'ssh',
          group: '\u9ed8\u8ba4\u5206\u7ec4',
          host: 'example.test'
        },
        { id: 'a71f2d50-c478-4f43-95be-2e7d4a3f4751', kind: 'ssh', group: 'Custom', host: 'example.org' }
      ])
    );
    const store = new ApplicationStore(root, path.join(root, 'no-legacy.json'));
    assert.deepEqual(
      store.list().map((connection) => connection.group),
      ['Default', 'Custom']
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('appearance follows the system by default and accepts manual overrides', () => {
  const root = temporary();
  try {
    const store = new ApplicationStore(root, path.join(root, 'no-legacy.json'));
    assert.equal(store.settings.theme, 'system');
    assert.equal(store.updateSettings({ theme: 'dark' }).theme, 'dark');
    assert.equal(store.updateSettings({ theme: 'light' }).theme, 'light');
    assert.equal(store.updateSettings({ theme: 'system' }).theme, 'system');
    assert.equal(new ApplicationStore(root, path.join(root, 'no-legacy.json')).settings.theme, 'system');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('existing fixed appearance migrates once to follow the system', () => {
  const root = temporary();
  try {
    fs.writeFileSync(path.join(root, 'settings.json'), JSON.stringify({ theme: 'light', fontSize: 18 }));
    const store = new ApplicationStore(root, path.join(root, 'no-legacy.json'));
    assert.equal(store.settings.theme, 'system');
    assert.equal(store.settings.fontSize, 18);
    store.updateSettings({ theme: 'dark' });
    assert.equal(new ApplicationStore(root, path.join(root, 'no-legacy.json')).settings.theme, 'dark');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('terminal cursor settings validate, persist and support older settings files', () => {
  const root = temporary();
  const legacy = path.join(root, 'no-legacy.json');
  try {
    fs.writeFileSync(path.join(root, 'settings.json'), JSON.stringify({ fontSize: 18 }));
    const store = new ApplicationStore(root, legacy);
    assert.equal(store.settings.cursorStyle, 'block');
    assert.equal(store.settings.cursorBlink, true);
    for (const cursorStyle of ['underline', 'bar', 'block'] as const) {
      store.updateSettings({ cursorStyle, cursorBlink: false });
      const reopened = new ApplicationStore(root, legacy);
      assert.equal(reopened.settings.cursorStyle, cursorStyle);
      assert.equal(reopened.settings.cursorBlink, false);
    }
    store.updateSettings({ cursorStyle: 'underline', cursorBlink: false });
    store.updateSettings({ cursorStyle: 'invalid' as any, cursorBlink: 'true' as any });
    assert.equal(store.settings.cursorStyle, 'underline');
    assert.equal(store.settings.cursorBlink, false);
    store.updateSettings({ cursorBlink: true });
    assert.equal(new ApplicationStore(root, legacy).settings.cursorBlink, true);
    fs.writeFileSync(path.join(root, 'settings.json'), JSON.stringify({ cursorStyle: null, cursorBlink: 1 }));
    const invalid = new ApplicationStore(root, legacy);
    assert.equal(invalid.settings.cursorStyle, 'block');
    assert.equal(invalid.settings.cursorBlink, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('terminal color schemes persist independently of the app theme', () => {
  const root = temporary();
  try {
    const store = new ApplicationStore(root, path.join(root, 'no-legacy.json'));
    assert.equal(store.settings.terminalColorScheme, 'auto');
    assert.equal(store.settings.terminalPalette, 'gnome');
    assert.equal(
      store.updateSettings({ terminalColorScheme: 'tango-dark', terminalPalette: 'tango' }).terminalColorScheme,
      'tango-dark'
    );
    store.updateSettings({ theme: 'light' });
    const reopened = new ApplicationStore(root, path.join(root, 'no-legacy.json'));
    assert.equal(reopened.settings.terminalColorScheme, 'tango-dark');
    assert.equal(reopened.settings.terminalPalette, 'tango');
    store.updateSettings({ terminalColorScheme: 'unknown' as any, terminalPalette: 'unknown' as any });
    assert.equal(store.settings.terminalColorScheme, 'tango-dark');
    assert.equal(store.settings.terminalPalette, 'tango');
    fs.writeFileSync(
      path.join(root, 'settings.json'),
      JSON.stringify({ terminalColorScheme: 'one-dark', terminalPalette: 'invalid', appearanceVersion: 1 })
    );
    const invalid = new ApplicationStore(root, path.join(root, 'no-legacy.json'));
    assert.equal(invalid.settings.terminalColorScheme, 'auto');
    assert.equal(invalid.settings.terminalPalette, 'gnome');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('GNOME Terminal color schemes and ANSI palettes are selectable independently', () => {
  for (const scheme of TERMINAL_COLOR_SCHEMES) {
    for (const palette of TERMINAL_PALETTES) {
      const theme = resolveTerminalTheme(scheme, palette, 'dark');
      for (const color of [
        'background',
        'foreground',
        'cursor',
        'selectionBackground',
        'red',
        'green',
        'yellow',
        'blue',
        'magenta',
        'cyan',
        'brightRed',
        'brightBlue'
      ] as const) {
        assert.match(theme[color], /^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i);
      }
    }
  }
  assert.notEqual(
    resolveTerminalTheme('auto', 'gnome', 'dark').background,
    resolveTerminalTheme('auto', 'gnome', 'light').background
  );
  assert.equal(
    resolveTerminalTheme('gnome-dark', 'gnome', 'dark').background,
    resolveTerminalTheme('gnome-dark', 'gnome', 'light').background
  );
  assert.equal(resolveTerminalTheme('gnome-dark', 'gnome', 'dark').red, '#c01c28');
  assert.equal(resolveTerminalTheme('tango-dark', 'tango', 'dark').brightBlue, '#729fcf');
  assert.equal(resolveTerminalTheme('solarized-light', 'solarized', 'dark').background, '#fdf6e3');
  assert.equal(resolveTerminalTheme('gnome-dark', 'xterm', 'dark').blue, '#0000ee');
});

test('invalid connections are rejected', () => {
  assert.throws(() => normalizeConnection({ kind: 'ssh', host: '-invalid' }));
  assert.throws(() => normalizeConnection({ kind: 'telnet', host: 'a b' }));
  assert.throws(() => normalizeConnection({ kind: 'ssh', host: 'ok', port: 65536 }));
  assert.throws(() => normalizeConnection({ kind: 'local' as any }));
  const serialDevice =
    process.platform === 'win32' ? 'COM3' : process.platform === 'darwin' ? '/dev/cu.usbserial-1' : '/dev/ttyUSB0';
  assert.equal(normalizeConnection({ kind: 'serial', device: serialDevice }).kind, 'serial');
});

test('serial device paths are validated for each supported platform', () => {
  assert.equal(validSerialDevice('COM3', 'win32'), true);
  assert.equal(validSerialDevice('com12', 'win32'), true);
  assert.equal(validSerialDevice('COM0', 'win32'), false);
  assert.equal(validSerialDevice('/dev/ttyUSB0', 'linux'), true);
  assert.equal(validSerialDevice('/dev/ttyACM1', 'linux'), true);
  assert.equal(validSerialDevice('/dev/serial/by-id/usb-adapter', 'linux'), true);
  assert.equal(validSerialDevice('/dev/cu.usbserial-1', 'darwin'), true);
  assert.equal(validSerialDevice('/dev/tty.usbserial-1', 'darwin'), true);
  assert.equal(validSerialDevice('/dev/ttyUSB0', 'win32'), false);
  assert.equal(validSerialDevice('/dev/tty/../bad', 'linux'), false);
});

test('macOS serial discovery prefers existing callout devices and preserves unmatched dial-in devices', () => {
  assert.deepEqual(
    preferMacCalloutDevices(
      [
        { path: '/dev/cu.usbserial-1' },
        { path: '/dev/tty.usbserial-1', manufacturer: 'FTDI' },
        { path: '/dev/tty.usbmodem-2', manufacturer: 'USB modem' },
        { path: '/dev/tty.unpaired' }
      ],
      new Set(['/dev/cu.usbserial-1', '/dev/cu.usbmodem-2'])
    ),
    [
      { path: '/dev/cu.usbserial-1', manufacturer: 'FTDI' },
      { path: '/dev/cu.usbmodem-2', manufacturer: 'USB modem' },
      { path: '/dev/tty.unpaired', manufacturer: '' }
    ]
  );
});

test('Telnet negotiation survives split IAC packets and escapes user input', () => {
  const codec = new TelnetCodec();
  assert.equal(codec.receive(Buffer.from([255])).display.length, 0);
  const response = codec.receive(Buffer.from([251, 1]));
  assert.deepEqual([...response.reply], [255, 253, 1]);
  assert.equal(codec.remoteEcho, true);
  codec.receive(Buffer.from([255, 253, 31]));
  assert.deepEqual([...codec.encode(Buffer.from([13, 255]))], [13, 0, 255, 255]);
  assert.deepEqual([...codec.windowSize()].slice(0, 3), [255, 250, 31]);
});
