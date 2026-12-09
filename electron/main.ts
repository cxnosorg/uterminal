import { app, BrowserWindow, Menu, ipcMain, dialog, nativeTheme, clipboard, session } from 'electron';
import type { BrowserWindowConstructorOptions, IpcMainEvent, IpcMainInvokeEvent, WebContents } from 'electron';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { ApplicationStore } from './application-store';
import { SessionManager } from './session-manager';
import { listSerialDevices } from './serial-devices';
import { isTrustedDocument, validSessionId, validTerminalInput, validTerminalSize } from './ipc-security';
import { parseConsoleLaunch, validateTelnetLaunch } from './console-launch';
import type { TelnetLaunch } from '../shared/ipc';

const MASTER_PASSWORD = '8fp1ohrcc3KbTG953KF3';

let mainWindow: BrowserWindow | null = null;
let settingsWindow: BrowserWindow | null = null;
let store: ApplicationStore;
let sessions: SessionManager;
const authRequests = new Map<string, { sessionId: string; finish: (value: string) => void }>();
const passwordSavePending = new Set<string>();
const trustedDocuments = new WeakMap<WebContents, string>();
const initialConsole = parseConsoleLaunch(process.argv);
const pendingConsoles: TelnetLaunch[] = initialConsole ? [initialConsole] : [];
const primaryInstance = app.requestSingleInstanceLock(initialConsole);
if (!primaryInstance) app.quit();
app.on('second-instance', (_event, _argv, _cwd, data) => {
  const launch = validateTelnetLaunch(data);
  if (launch) {
    pendingConsoles.push(launch);
    if (sessions) startMain();
    send('console:pending', null);
  }
  const window = mainWindow || settingsWindow;
  if (window && !window.isDestroyed()) {
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  }
});
const settingsPayload = () => ({
  ...store.settings,
  effectiveTheme: nativeTheme.shouldUseDarkColors ? 'dark' : 'light',
  platform: process.platform
});

function broadcastTheme() {
  const theme = nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
  for (const window of [mainWindow, settingsWindow]) {
    if (window && !window.isDestroyed()) {
      window.setBackgroundColor(theme === 'dark' ? '#0b1019' : '#f9fbfd');
      window.webContents.send('settings:changed', settingsPayload());
    }
  }
}

function send(channel: string, value: unknown) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, value);
}

function createWindow(
  file: string,
  options: BrowserWindowConstructorOptions,
  preloadFile: 'preload.js' | 'settings-preload.js' = 'preload.js'
) {
  const window = new BrowserWindow({
    ...options,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0b1019' : '#f9fbfd',
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset' as const } : {}),
    webPreferences: {
      preload: path.join(__dirname, preloadFile),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      sandbox: true
    }
  });
  const documentPath = path.join(__dirname, '..', 'renderer-dist', file);
  trustedDocuments.set(window.webContents, pathToFileURL(documentPath).href);
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.webContents.on('will-attach-webview', (event) => event.preventDefault());
  void window.loadFile(documentPath).catch((error) => {
    if (window.isDestroyed()) return;
    dialog.showErrorBox('Unable to load UTerminal', error.message);
    window.close();
  });
  return window;
}

function openSettings() {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.show();
    settingsWindow.focus();
    return;
  }
  settingsWindow = createWindow(
    'settings.html',
    {
      width: 540,
      height: 590,
      minWidth: 500,
      minHeight: 500,
      title: 'UTerminal Settings',
      resizable: true
    },
    'settings-preload.js'
  );
  settingsWindow.on('closed', () => {
    settingsWindow = null;
  });
}

function requestAuth(sessionId: string, prompt: string) {
  if (!mainWindow || mainWindow.isDestroyed()) return Promise.reject(new Error('Main window is closed'));
  return new Promise<string>((resolve, reject) => {
    const requestId = randomUUID();
    const timeout = setTimeout(() => {
      authRequests.delete(requestId);
      send('auth:cancel', requestId);
      reject(new Error('Authentication timed out'));
    }, 120000);
    authRequests.set(requestId, {
      sessionId,
      finish: (value) => {
        clearTimeout(timeout);
        resolve(value);
      }
    });
    mainWindow.webContents.send('auth:request', { requestId, sessionId, prompt: String(prompt).slice(0, 500) });
  });
}

function cancelAuthRequests(sessionId?: string) {
  for (const [requestId, request] of authRequests) {
    if (sessionId && request.sessionId !== sessionId) continue;
    authRequests.delete(requestId);
    request.finish('');
    send('auth:cancel', requestId);
  }
}

async function offerPasswordSave(connectionId: string, password: string) {
  const connection = store.get(connectionId);
  if (!connection || connection.kind !== 'ssh' || !store.vault.unlocked) return;
  const policy = connection.passwordSavePolicy || 'ask';
  if (policy === 'never' || passwordSavePending.has(connectionId)) return;
  passwordSavePending.add(connectionId);
  try {
    if (policy === 'always') {
      await store.saveAuthenticatedPassword(connectionId, password, 'always');
    } else {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      const answer = await dialog.showMessageBox(mainWindow, {
        type: 'question',
        title: 'Save SSH password',
        message: 'SSH authentication succeeded',
        detail: `Save the password just entered for "${connection.name || connection.host}" for future connections?`,
        buttons: ['Do not save', 'Save password'],
        defaultId: 0,
        cancelId: 0,
        checkboxLabel: 'Do not ask again for this connection'
      });
      if (!store.get(connectionId)) return;
      if (answer.response === 1) {
        await store.saveAuthenticatedPassword(connectionId, password, answer.checkboxChecked ? 'always' : 'ask');
      } else if (answer.checkboxChecked) {
        store.setPasswordSavePolicy(connectionId, 'never');
      } else return;
    }
    send('connections:changed', store.list());
  } finally {
    passwordSavePending.delete(connectionId);
  }
}

async function confirmHost(host: string, port: number, fingerprint: string, changed = false) {
  const answer = await dialog.showMessageBox(mainWindow, {
    type: 'warning',
    buttons: ['Reject', 'Accept and connect'],
    defaultId: 1,
    cancelId: 0,
    title: changed ? 'SSH host key changed' : 'Confirm SSH host key',
    message: changed
      ? `The host key for ${host}:${port} has changed`
      : `First connection to ${host}:${port}`,
    detail: changed
      ? `Someone may be intercepting your connection, or the server was reinstalled and generated a new key. Verify this fingerprint with the server administrator before accepting. Accepting will replace the saved fingerprint.\n\nNew fingerprint:\n${fingerprint}`
      : `Verify the server fingerprint:\n${fingerprint}`
  });
  return answer.response === 1;
}

function authorized(event: IpcMainEvent | IpcMainInvokeEvent, allowSettings = false) {
  if (event.senderFrame !== event.sender.mainFrame) return false;
  if (!isTrustedDocument(event.senderFrame?.url, trustedDocuments.get(event.sender))) return false;
  return [mainWindow, ...(allowSettings ? [settingsWindow] : [])].some(
    (window) => window && !window.isDestroyed() && window.webContents.id === event.sender.id
  );
}
function startMain() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.show();
    mainWindow.focus();
    return;
  }
  mainWindow = createWindow('index.html', {
    width: 1220,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    title: 'UTerminal'
  });
  if (!sessions) sessions = new SessionManager(store, send, confirmHost, requestAuth, offerPasswordSave);
  const cleanRendererSessions = () => {
    cancelAuthRequests();
    sessions.closeAll();
  };
  const renderer = mainWindow.webContents;
  renderer.on('render-process-gone', cleanRendererSessions);
  renderer.on('did-start-navigation', (_event, url, isInPlace, isMainFrame) => {
    if (isMainFrame && !isInPlace && isTrustedDocument(url, trustedDocuments.get(renderer))) cleanRendererSessions();
  });
  mainWindow.on('closed', () => {
    cancelAuthRequests();
    mainWindow = null;
    sessions.closeAll();
  });
}
function handle(channel: string, function_: (...args: any[]) => any, allowSettings = false) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!authorized(event, allowSettings)) throw new Error('Invalid request origin');
    return function_(...args);
  });
}

app.whenReady().then(async () => {
  if (!primaryInstance) return;
  app.setName('UTerminal');
  const canReadLocalFonts = (
    contents: WebContents | null,
    permission: string,
    details: { isMainFrame: boolean; requestingUrl?: string }
  ) =>
    permission === 'local-fonts' &&
    details.isMainFrame &&
    contents !== null &&
    contents === settingsWindow?.webContents &&
    isTrustedDocument(details.requestingUrl, trustedDocuments.get(contents));
  session.defaultSession.setPermissionCheckHandler((contents, permission, _origin, details) =>
    canReadLocalFonts(contents, permission, details)
  );
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) =>
    callback(canReadLocalFonts(contents, permission, details))
  );
  Menu.setApplicationMenu(null);
  store = new ApplicationStore(app.getPath('userData'));
  try {
    if (store.vaultConfigured) await store.unlockVault(MASTER_PASSWORD);
    else await store.setupVault(MASTER_PASSWORD, MASTER_PASSWORD);
  } catch (error) {
    dialog.showErrorBox(
      'Unable to unlock vault',
      'The existing vault uses a different password. Startup stopped to protect saved SSH passwords.'
    );
    app.quit();
    return;
  }
  nativeTheme.themeSource = store.settings.theme;
  nativeTheme.on('updated', broadcastTheme);

  handle('app:init', () => ({ connections: store.list(), settings: settingsPayload(), version: app.getVersion() }));
  handle('settings:init', () => settingsPayload(), true);
  handle('clipboard:read', () => clipboard.readText());
  handle('clipboard:write', (text: unknown) => {
    if (typeof text !== 'string' || text.length > 16 * 1024 * 1024) throw new Error('Invalid clipboard text');
    clipboard.writeText(text);
  });
  handle('connections:save', async (connection) => {
    const saved = await store.save(connection);
    send('connections:changed', store.list());
    return saved;
  });
  handle('connections:delete', (id) => {
    store.delete(id);
    send('connections:changed', store.list());
  });
  handle(
    'settings:update',
    (input) => {
      const value = store.updateSettings(input);
      nativeTheme.themeSource = value.theme;
      broadcastTheme();
      return settingsPayload();
    },
    true
  );
  handle('settings:open', openSettings);
  handle('window:toggle-maximize', () => {
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isFullScreen()) return;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  });
  handle('ssh:choose-key', async (currentPath: unknown) => {
    if (!mainWindow || mainWindow.isDestroyed()) throw new Error('Main window is closed');
    const home = app.getPath('home');
    const entered = typeof currentPath === 'string' ? currentPath.trim().replace(/^~(?=\/)/, home) : '';
    const defaultPath =
      entered && path.isAbsolute(entered) && !entered.includes('\0') && entered.length < 4096
        ? entered
        : path.join(home, '.ssh');
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose SSH private key',
      buttonLabel: 'Select',
      defaultPath,
      properties: ['openFile', 'showHiddenFiles']
    });
    return result.canceled ? null : result.filePaths[0] || null;
  });
  handle('serial:list', listSerialDevices);
  handle('console:take', () => pendingConsoles.splice(0));
  handle('session:open', async (target: unknown) => {
    const launch = validateTelnetLaunch(target);
    if (launch) {
      return sessions.open({ kind: 'telnet', host: launch.host, port: launch.port, name: launch.title }, launch);
    }
    const id = target;
    if (!validSessionId(id)) throw new Error('Invalid connection id');
    const connection = store.get(id);
    if (!connection) throw new Error('Connection not found');
    return sessions.open(connection);
  });
  handle('session:close', (id) => {
    cancelAuthRequests(id);
    sessions.discard(id);
  });
  handle('session:ready', (id) => sessions.ready(id));
  handle('sftp:list', (id, remotePath) => sessions.list(id, remotePath));
  handle('sftp:mkdir', (id, remotePath) => sessions.mkdir(id, remotePath));
  handle('sftp:delete', (id, remotePath) => sessions.deleteRemote(id, remotePath));
  handle('sftp:upload', (id, directory, paths) => sessions.upload(id, directory, paths));
  handle('sftp:download', (id, remotePath) => sessions.download(id, remotePath, mainWindow));
  handle('sftp:cancel', (id) => sessions.cancelTransfer(id));

  ipcMain.on('session:input', (event, id, data) => {
    if (authorized(event) && validSessionId(id) && validTerminalInput(data)) {
      try {
        sessions.input(id, data);
      } catch { }
    }
  });
  ipcMain.on('session:resize', (event, id, cols, rows) => {
    if (authorized(event) && validSessionId(id) && validTerminalSize(cols, rows)) {
      try {
        sessions.resize(id, cols, rows);
      } catch { }
    }
  });
  ipcMain.on('auth:respond', (event, id, value) => {
    if (!authorized(event) || !validSessionId(id) || typeof value !== 'string' || value.length > 16384) return;
    const request = authRequests.get(id);
    if (!request) return;
    authRequests.delete(id);
    request.finish(typeof value === 'string' ? value : '');
  });
  app.on('activate', () => {
    if (store.vault.unlocked) startMain();
  });
  startMain();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
app.on('before-quit', () => {
  sessions?.closeAll();
  store?.lockVault();
});
