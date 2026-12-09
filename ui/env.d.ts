/// <reference types="vite/client" />
import type { SettingsApi, UTerminalApi } from '../shared/ipc';

declare global {
  interface Window {
    /** Exposed only by the main window's preload. */
    readonly uterminal: UTerminalApi;
    /** Exposed only by the settings window's narrower preload. */
    readonly uterminalSettings: SettingsApi;
  }
}
