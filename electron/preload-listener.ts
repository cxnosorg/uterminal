import { ipcRenderer } from 'electron';
import type { IpcRendererEvent } from 'electron';

export function onIpcEvent<T>(channel: string, callback: (value: T) => void): () => void {
  const handler = (_event: IpcRendererEvent, value: T) => callback(value);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}
