import { contextBridge, ipcRenderer } from 'electron';
import type { SettingsApi } from '../shared/ipc';
import { onIpcEvent } from './preload-listener';

const settingsBridge: SettingsApi = Object.freeze({
  initSettings: () => ipcRenderer.invoke('settings:init'),
  updateSettings: (value) => ipcRenderer.invoke('settings:update', value),
  onSettings: (callback) => onIpcEvent('settings:changed', callback)
});

contextBridge.exposeInMainWorld('uterminalSettings', settingsBridge);
