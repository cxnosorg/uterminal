import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { Vault, type Envelope } from './vault';

import {
  DEFAULT_SETTINGS,
  TERMINAL_COLOR_SCHEMES,
  TERMINAL_CURSOR_STYLES,
  TERMINAL_FONT_FAMILY_MAX_LENGTH,
  TERMINAL_FONT_SIZE,
  TERMINAL_PALETTES
} from '../shared/models';
import type { Connection, ConnectionInput, ConnectionKind, PasswordSavePolicy, Settings } from "../shared/models";

const KINDS = new Set(['ssh', 'telnet', 'serial']);

export function validSerialDevice(device: string, platform: NodeJS.Platform = process.platform): boolean {
  if (platform === 'win32') return /^COM[1-9]\d*$/i.test(device);
  if (platform === 'darwin') return /^\/dev\/(?:cu|tty)\.[^/\0]+$/.test(device);
  return /^\/dev\/(?:tty[^/\0]+|rfcomm\d+|serial\/by-(?:id|path)\/[^/\0]+)$/.test(device);
}

function readJSON<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return structuredClone(fallback);
    throw error;
  }
}

function writeJSON(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(value, null, 2), { mode: 0o600 });
    fs.renameSync(temporary, file);
    fs.chmodSync(file, 0o600);
  } finally {
    try {
      fs.unlinkSync(temporary);
    } catch { }
  }
}

export function normalizeConnection(input: ConnectionInput): Connection {
  if (!input || typeof input !== 'object') throw new Error('Invalid connection parameters');
  const kind = String(input.kind || 'ssh').toLowerCase();
  if (!KINDS.has(kind)) throw new Error('Invalid connection type');
  const connection = {
    id: typeof input.id === 'string' && /^[a-f0-9-]{36}$/i.test(input.id) ? input.id : randomUUID(),
    kind: kind as ConnectionKind,
    name: String(input.name || '')
      .trim()
      .slice(0, 120),
    group:
      String(input.group || 'Default')
        .trim()
        .slice(0, 80) || 'Default',
    host: String(input.host || '').trim(),
    port: Number(input.port || (kind === 'telnet' ? 23 : 22)),
    username: String(input.username || '').trim(),
    identityFile: String(input.identityFile || '').trim(),
    device: String(input.device || '').trim(),
    baud: Number(input.baud || 115200),
    dataBits: Number(input.dataBits || 8),
    stopBits: Number(input.stopBits || 1),
    parity: String(input.parity || 'none'),
    flowControl: String(input.flowControl || 'none'),
    note: String(input.note || '').slice(0, 1000),
    passwordSavePolicy: (['ask', 'always', 'never'].includes(input.passwordSavePolicy)
      ? input.passwordSavePolicy
      : 'ask') as PasswordSavePolicy
  };
  if (kind === 'ssh' || kind === 'telnet') {
    if (!connection.host || connection.host.startsWith('-') || /[\s\0]/.test(connection.host))
      throw new Error('Enter a valid hostname or IP address');
    if (!Number.isInteger(connection.port) || connection.port < 1 || connection.port > 65535)
      throw new Error('Port must be between 1 and 65535');
    if (/^[\s-]|\s|\0/.test(connection.username)) throw new Error('Invalid username');
  }
  if (kind === 'serial') {
    if (!validSerialDevice(connection.device)) throw new Error('Select a serial device');
    if (!Number.isInteger(connection.baud) || connection.baud < 1200 || connection.baud > 3000000)
      throw new Error('Invalid baud rate');
    if (
      ![5, 6, 7, 8].includes(connection.dataBits) ||
      ![1, 2].includes(connection.stopBits) ||
      !['none', 'even', 'odd'].includes(connection.parity) ||
      !['none', 'hardware', 'software'].includes(connection.flowControl)
    )
      throw new Error('Invalid serial settings');
  }
  return connection;
}

export function migrateLegacy(baseDir: string, legacyFile: string) {
  const target = path.join(baseDir, 'connections.json');
  if (fs.existsSync(target) || !fs.existsSync(legacyFile)) return;
  const legacy = readJSON(legacyFile, []);
  if (!Array.isArray(legacy)) return;
  const mapped: Connection[] = [];
  for (const item of legacy) {
    try {
      const kind = { SSH: 'ssh', Telnet: 'telnet', '\u4e32\u53e3': 'serial' }[item.kind];
      if (!kind) continue;
      mapped.push(normalizeConnection({ ...item, kind }));
    } catch { }
  }
  writeJSON(target, mapped);
}

export class ApplicationStore {
  baseDir: string;
  connections: Connection[];
  settings: Settings;
  secrets: Record<string, string | Envelope>;
  vault: Vault;
  hostKeys: Record<string, string>;
  constructor(
    baseDir: string,
    legacyFile = path.join(os.homedir(), 'Library/Application Support/HarborTerm/connections.json')
  ) {
    this.baseDir = baseDir;
    fs.mkdirSync(baseDir, { recursive: true, mode: 0o700 });
    if (process.platform === 'darwin') migrateLegacy(baseDir, legacyFile);
    this.connections = readJSON<Connection[]>(path.join(baseDir, 'connections.json'), []).map((item) => ({
      ...item,
      group: item.group === '\u9ed8\u8ba4\u5206\u7ec4' ? 'Default' : item.group
    }));
    const settingsFile = path.join(baseDir, 'settings.json');
    const savedSettings = readJSON<Partial<Settings> & { appearanceVersion?: number }>(settingsFile, {});
    if (['dark', 'light'].includes(savedSettings.theme) && savedSettings.appearanceVersion !== 1) {
      savedSettings.theme = 'system';
      savedSettings.appearanceVersion = 1;
      writeJSON(settingsFile, savedSettings);
    }
    const { appearanceVersion: _appearanceVersion, ...settings } = savedSettings;
    this.settings = { ...DEFAULT_SETTINGS, ...settings } as Settings;
    if (!TERMINAL_COLOR_SCHEMES.includes(this.settings.terminalColorScheme)) this.settings.terminalColorScheme = 'auto';
    if (!TERMINAL_PALETTES.includes(this.settings.terminalPalette)) this.settings.terminalPalette = 'gnome';
    if (!TERMINAL_CURSOR_STYLES.includes(this.settings.cursorStyle))
      this.settings.cursorStyle = DEFAULT_SETTINGS.cursorStyle;
    if (typeof this.settings.cursorBlink !== 'boolean') this.settings.cursorBlink = DEFAULT_SETTINGS.cursorBlink;
    this.secrets = readJSON<Record<string, string | Envelope>>(path.join(baseDir, 'credentials.json'), {});
    this.vault = new Vault(baseDir);
    this.hostKeys = readJSON<Record<string, string>>(path.join(baseDir, 'trusted-hosts.json'), {});
  }
  get vaultConfigured() {
    return this.vault.configured;
  }
  async setupVault(password: string, confirmation: string) {
    if (password !== confirmation) throw new Error('The master passwords do not match');
    await this.vault.setup(password);
  }
  async unlockVault(password: string) {
    await this.vault.unlock(password);
  }
  lockVault() {
    this.vault.lock();
  }
  list() {
    return this.connections.map((item) => ({
      ...item,
      hasPassword: Boolean(this.secrets[item.id] && typeof this.secrets[item.id] !== 'string')
    }));
  }
  get(id: string) {
    return this.connections.find((item) => item.id === id);
  }
  async save(input: ConnectionInput) {
    if (!this.vault.unlocked) throw new Error('Unlock the vault first');
    const item = normalizeConnection({
      ...input,
      passwordSavePolicy: input.passwordSavePolicy ?? this.get(input.id)?.passwordSavePolicy
    });
    const previous = this.get(item.id);
    const nextSecrets = { ...this.secrets };
    if (item.kind !== 'ssh' || input.rememberPassword === false) delete nextSecrets[item.id];
    else if (input.rememberPassword && typeof input.password === 'string' && input.password.length) {
      nextSecrets[item.id] = this.vault.encrypt(input.password, item.id);
    } else if (input.rememberPassword && (!nextSecrets[item.id] || typeof nextSecrets[item.id] === 'string')) {
      const source = !input.id && input.duplicateFromId ? this.get(input.duplicateFromId) : null;
      const sourceSecret = source?.kind === 'ssh' ? this.secrets[source.id] : null;
      if (!source || !sourceSecret || typeof sourceSecret === 'string') throw new Error('Enter an SSH password to save');
      // Keep the read/modify/write operation synchronous so concurrent saves cannot
      // overwrite credentials using a snapshot taken before an async boundary.
      nextSecrets[item.id] = this.vault.encrypt(this.vault.decrypt(sourceSecret, source.id), item.id);
    }
    const next = [...this.connections];
    const index = next.findIndex((existing) => existing.id === item.id);
    if (index === -1) next.push(item);
    else next[index] = item;
    writeJSON(path.join(this.baseDir, 'credentials.json'), nextSecrets);
    writeJSON(path.join(this.baseDir, 'connections.json'), next);
    this.secrets = nextSecrets;
    this.connections = next;
    return { ...item, hasPassword: Boolean(nextSecrets[item.id]), wasExisting: Boolean(previous) };
  }
  async saveAuthenticatedPassword(id: string, password: string, policy?: PasswordSavePolicy) {
    const connection = this.get(id);
    if (!connection || connection.kind !== 'ssh') throw new Error('SSH connection not found');
    if (typeof password !== 'string' || !password) throw new Error('SSH password is empty');
    return this.save({
      ...connection,
      passwordSavePolicy: policy ?? connection.passwordSavePolicy,
      rememberPassword: true,
      password
    });
  }
  setPasswordSavePolicy(id: string, policy: PasswordSavePolicy) {
    if (!['ask', 'always', 'never'].includes(policy)) throw new Error('Invalid password save policy');
    const connection = this.get(id);
    if (!connection || connection.kind !== 'ssh') throw new Error('SSH connection not found');
    const next = this.connections.map((item) => (item.id === id ? { ...item, passwordSavePolicy: policy } : item));
    writeJSON(path.join(this.baseDir, 'connections.json'), next);
    this.connections = next;
  }
  async password(id: string) {
    const encoded = this.secrets[id];
    if (!encoded) return null;
    if (typeof encoded === 'string') return null;
    return this.vault.decrypt(encoded, id);
  }
  delete(id: string) {
    const nextConnections = this.connections.filter((item) => item.id !== id);
    const nextSecrets = { ...this.secrets };
    delete nextSecrets[id];
    writeJSON(path.join(this.baseDir, 'credentials.json'), nextSecrets);
    writeJSON(path.join(this.baseDir, 'connections.json'), nextConnections);
    this.connections = nextConnections;
    this.secrets = nextSecrets;
  }
  updateSettings(input: Partial<Settings>) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid settings');
    const next = { ...this.settings };
    if (['system', 'dark', 'light'].includes(input.theme)) next.theme = input.theme;
    if (TERMINAL_COLOR_SCHEMES.includes(input.terminalColorScheme))
      next.terminalColorScheme = input.terminalColorScheme;
    if (TERMINAL_PALETTES.includes(input.terminalPalette)) next.terminalPalette = input.terminalPalette;
    if (typeof input.fontFamily === 'string' && input.fontFamily.length <= TERMINAL_FONT_FAMILY_MAX_LENGTH)
      next.fontFamily = input.fontFamily;
    if (Number.isFinite(input.fontSize))
      next.fontSize = Math.min(TERMINAL_FONT_SIZE.max, Math.max(TERMINAL_FONT_SIZE.min, Number(input.fontSize)));
    if (TERMINAL_CURSOR_STYLES.includes(input.cursorStyle)) next.cursorStyle = input.cursorStyle;
    if (typeof input.cursorBlink === 'boolean') next.cursorBlink = input.cursorBlink;
    writeJSON(path.join(this.baseDir, 'settings.json'), { ...next, appearanceVersion: 1 });
    this.settings = next;
    return next;
  }
  trustHost(endpoint: string, fingerprint: string) {
    const next = { ...this.hostKeys, [endpoint]: fingerprint };
    writeJSON(path.join(this.baseDir, 'trusted-hosts.json'), next);
    this.hostKeys = next;
  }
}
