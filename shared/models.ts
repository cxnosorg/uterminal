export type ConnectionKind = 'ssh' | 'telnet' | 'serial';
export type PasswordSavePolicy = 'ask' | 'always' | 'never';
export interface Connection {
  id: string;
  kind: ConnectionKind;
  name: string;
  group: string;
  host: string;
  port: number;
  username: string;
  identityFile: string;
  device: string;
  baud: number;
  dataBits: number;
  stopBits: number;
  parity: string;
  flowControl: string;
  note: string;
  passwordSavePolicy?: PasswordSavePolicy;
}
export type ConnectionInput = Partial<Connection> & {
  duplicateFromId?: string;
  rememberPassword?: boolean;
  password?: string;
  hasPassword?: boolean;
};
export const TERMINAL_COLOR_SCHEMES = [
  'auto',
  'black-on-light-yellow',
  'black-on-white',
  'gray-on-black',
  'green-on-black',
  'white-on-black',
  'gnome-light',
  'gnome-dark',
  'tango-light',
  'tango-dark',
  'solarized-light',
  'solarized-dark'
] as const;
export type TerminalColorScheme = (typeof TERMINAL_COLOR_SCHEMES)[number];
export const TERMINAL_PALETTES = ['gnome', 'tango', 'linux-console', 'xterm', 'rxvt', 'solarized'] as const;
export type TerminalPalette = (typeof TERMINAL_PALETTES)[number];
export const TERMINAL_CURSOR_STYLES = ['block', 'underline', 'bar'] as const;
export const TERMINAL_FONT_SIZE = { min: 10, max: 32 } as const;
export const TERMINAL_FONT_FAMILY_MAX_LENGTH = 99;
export interface Settings {
  theme: 'system' | 'dark' | 'light';
  terminalColorScheme: TerminalColorScheme;
  terminalPalette: TerminalPalette;
  fontFamily: string;
  fontSize: number;
  cursorStyle: (typeof TERMINAL_CURSOR_STYLES)[number];
  cursorBlink: boolean;
}
export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  theme: 'system',
  terminalColorScheme: 'auto',
  terminalPalette: 'gnome',
  fontFamily: 'monospace',
  fontSize: 14,
  cursorStyle: 'block',
  cursorBlink: true
});
