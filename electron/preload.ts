import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { UTerminalApi } from '../shared/ipc';
import { onIpcEvent } from './preload-listener';

const bridge: UTerminalApi = Object.freeze({
  init: () => ipcRenderer.invoke('app:init'),
  saveConnection: (value) => ipcRenderer.invoke('connections:save', value),
  deleteConnection: (id) => ipcRenderer.invoke('connections:delete', id),
  updateSettings: (value) => ipcRenderer.invoke('settings:update', value),
  openSettings: () => ipcRenderer.invoke('settings:open'),
  toggleMaximize: () => ipcRenderer.invoke('window:toggle-maximize'),
  readClipboard: () => ipcRenderer.invoke('clipboard:read'),
  writeClipboard: (text) => ipcRenderer.invoke('clipboard:write', text),
  chooseIdentityFile: (currentPath) => ipcRenderer.invoke('ssh:choose-key', currentPath),
  listSerial: () => ipcRenderer.invoke('serial:list'),
  openSession: (target) => ipcRenderer.invoke('session:open', target),
  takeConsoleLaunches: () => ipcRenderer.invoke('console:take'),
  closeSession: (id) => ipcRenderer.invoke('session:close', id),
  readySession: (id) => ipcRenderer.invoke('session:ready', id),
  sendInput: (id, data) => ipcRenderer.send('session:input', id, data),
  resize: (id, cols, rows) => ipcRenderer.send('session:resize', id, cols, rows),
  listRemote: (id, remotePath) => ipcRenderer.invoke('sftp:list', id, remotePath),
  mkdirRemote: (id, remotePath) => ipcRenderer.invoke('sftp:mkdir', id, remotePath),
  deleteRemote: (id, remotePath) => ipcRenderer.invoke('sftp:delete', id, remotePath),
  uploadFile: (id, directory, file) => {
    const localPath = webUtils.getPathForFile(file);
    return ipcRenderer.invoke('sftp:upload', id, directory, [localPath]);
  },
  download: (id, remotePath) => ipcRenderer.invoke('sftp:download', id, remotePath),
  cancelTransfer: (id) => ipcRenderer.invoke('sftp:cancel', id),
  respondAuth: (id, value) => ipcRenderer.send('auth:respond', id, value),
  onSessions: (callback) => onIpcEvent('session:event', callback),
  onConsoleLaunch: (callback) => onIpcEvent('console:pending', callback),
  onConnections: (callback) => onIpcEvent('connections:changed', callback),
  onSettings: (callback) => onIpcEvent('settings:changed', callback),
  onCommand: (callback) => onIpcEvent('app:command', callback),
  onAuth: (callback) => onIpcEvent('auth:request', callback),
  onAuthCancel: (callback) => onIpcEvent('auth:cancel', callback)
});
contextBridge.exposeInMainWorld('uterminal', bridge);
