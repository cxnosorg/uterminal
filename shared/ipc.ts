import type { Connection, ConnectionInput, Settings } from './models';

export type UiConnection = Connection & { hasPassword: boolean };
export type UiSettings = Settings & { effectiveTheme: 'dark' | 'light'; platform: NodeJS.Platform };
export interface RemoteFile {
  name: string;
  path: string;
  isDirectory: boolean;
  isSymlink: boolean;
  size: number;
  mtime?: number;
}
export interface RemoteListing {
  path: string;
  files: RemoteFile[];
}
export interface SessionInfo {
  launch: SessionLaunch | null;
  id: string;
  connectionId: string | null;
  title: string;
  kind: Connection['kind'];
}
export interface TelnetLaunch {
  type: 'telnet';
  host: string;
  port: number;
  title: string;
  projectId?: string;
  nodeId?: string;
}
export type SessionLaunch = { type: 'connection'; connectionId: string } | TelnetLaunch;
export type SessionEvent = { id: string } & (
  | { event: 'data'; value: string | Uint8Array | number[] }
  | { event: 'status'; value: string }
  | { event: 'sftp'; value: boolean }
  | { event: 'progress'; value: { direction: 'upload' | 'download'; name: string; done: number; total: number } }
);
export interface SettingsApi {
  initSettings(): Promise<UiSettings>;
  updateSettings(value: Partial<Settings>): Promise<UiSettings>;
  onSettings(callback: (value: UiSettings) => void): () => void;
}
export interface UTerminalApi {
  init(): Promise<{ connections: UiConnection[]; settings: UiSettings; version: string }>;
  saveConnection(value: ConnectionInput): Promise<UiConnection>;
  deleteConnection(id: string): Promise<void>;
  updateSettings(value: Partial<Settings>): Promise<UiSettings>;
  openSettings(): Promise<void>;
  toggleMaximize(): Promise<void>;
  readClipboard(): Promise<string>;
  writeClipboard(text: string): Promise<void>;
  chooseIdentityFile(currentPath: string): Promise<string | null>;
  listSerial(): Promise<Array<{ path: string; manufacturer: string }>>;
  openSession(target: string | TelnetLaunch): Promise<SessionInfo>;
  takeConsoleLaunches(): Promise<TelnetLaunch[]>;
  closeSession(id: string): Promise<void>;
  readySession(id: string): Promise<void>;
  sendInput(id: string, data: string): void;
  resize(id: string, cols: number, rows: number): void;
  listRemote(id: string, remotePath?: string): Promise<RemoteListing>;
  mkdirRemote(id: string, remotePath: string): Promise<void>;
  deleteRemote(id: string, remotePath: string): Promise<void>;
  uploadFile(id: string, directory: string, file: File): Promise<RemoteListing>;
  download(id: string, remotePath: string): Promise<string | null>;
  cancelTransfer(id: string): Promise<void>;
  respondAuth(id: string, value: string): void;
  onSessions(callback: (value: SessionEvent) => void): () => void;
  onConsoleLaunch(callback: () => void): () => void;
  onConnections(callback: (value: UiConnection[]) => void): () => void;
  onSettings(callback: (value: UiSettings) => void): () => void;
  onCommand(callback: (value: string) => void): () => void;
  onAuth(callback: (value: { requestId: string; sessionId: string; prompt: string }) => void): () => void;
  onAuthCancel(callback: (requestId: string) => void): () => void;
}
