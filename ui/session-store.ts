import type { Terminal } from '@xterm/xterm';
import type { FitAddon } from '@xterm/addon-fit';
import type { SessionInfo, SessionEvent, TelnetLaunch, UiSettings, UTerminalApi } from '../shared/ipc';
import { reconnectTab } from './session-reconnect';
import { resolveTerminalTheme } from './terminal-color-schemes';
import type { TerminalSearchAddon } from './terminal-search-addon';

export interface Transfer {
  direction: 'upload' | 'download';
  name: string;
  done: number;
  total: number;
  started: number;
  updatedAt: number;
  finished?: boolean;
}
export interface SessionTab extends SessionInfo {
  // Stable React identity survives replacement of the transport during reconnect.
  key: string;
  terminal: Terminal;
  fit: FitAddon;
  search: Pick<TerminalSearchAddon, 'find' | 'clear'>;
  status: string;
  ended: boolean;
  closing?: boolean;
  reconnecting?: boolean;
  sftpAvailable?: boolean;
  ready?: boolean;
  transfer?: Transfer;
}
export interface SessionSnapshot {
  readonly tabs: readonly SessionView[];
  readonly selected: string | null;
}
// React observes immutable data only. Mutable xterm/transport handles stay in the store.
export type SessionView = Readonly<
  Pick<
    SessionTab,
    'key' | 'id' | 'connectionId' | 'title' | 'kind' | 'status' | 'ended' | 'sftpAvailable' | 'reconnecting'
  > & { transfer?: Readonly<Transfer> }
>;
export type TerminalFactory = () => Pick<SessionTab, 'terminal' | 'fit' | 'search'>;

function consoleKey(launch: TelnetLaunch) {
  return launch.projectId && launch.nodeId
    ? JSON.stringify([launch.projectId, launch.nodeId])
    : JSON.stringify([launch.host.toLowerCase(), launch.port, launch.title]);
}

// Session lifetime is independent of React rendering and tab visibility.
export class SessionStore {
  private tabs = new Map<string, SessionTab>();
  private listeners = new Set<() => void>();
  private snapshot: SessionSnapshot = Object.freeze({ tabs: Object.freeze([]), selected: null });
  private disposed = false;
  private owners = 0;
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private consoleQueue = Promise.resolve();
  private reconnects = new Map<string, Promise<void>>();
  constructor(
    readonly api: UTerminalApi,
    private factory: TerminalFactory,
    private report: (error: unknown) => void
  ) { }
  // React Strict Mode replays effects. Release only after a genuine unmount,
  // not during the synchronous cleanup/setup replay.
  retain() {
    this.owners++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.owners--;
      queueMicrotask(() => {
        if (!this.owners) this.dispose();
      });
    };
  }
  getSnapshot = () => this.snapshot;
  getRuntime = (key: string) => [...this.tabs.values()].find((tab) => tab.key === key);
  configure(key: string, settings: UiSettings) {
    const terminal = this.getRuntime(key)?.terminal;
    if (!terminal || this.disposed) return;
    terminal.options.fontFamily = settings.fontFamily || 'monospace';
    terminal.options.fontSize = settings.fontSize;
    terminal.options.cursorStyle = settings.cursorStyle;
    terminal.options.cursorBlink = settings.cursorBlink;
    terminal.options.theme = resolveTerminalTheme(
      settings.terminalColorScheme,
      settings.terminalPalette,
      settings.effectiveTheme
    );
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private publish(selected = this.snapshot.selected) {
    const tabs = [...this.tabs.values()].map((tab) =>
      Object.freeze({
        key: tab.key,
        id: tab.id,
        connectionId: tab.connectionId,
        title: tab.title,
        kind: tab.kind,
        status: tab.status,
        ended: tab.ended,
        sftpAvailable: tab.sftpAvailable,
        reconnecting: tab.reconnecting,
        transfer: tab.transfer ? Object.freeze({ ...tab.transfer }) : undefined
      })
    );
    this.snapshot = Object.freeze({ tabs: Object.freeze(tabs), selected });
    for (const listener of this.listeners) listener();
  }
  select = (key: string) => {
    if (this.getRuntime(key) && this.snapshot.selected !== key) this.publish(key);
  };
  reorder = (sourceKey: string, targetKey: string, position: 'before' | 'after' = 'before') => {
    if (sourceKey === targetKey) return;
    const source = [...this.tabs.values()].find((tab) => tab.key === sourceKey);
    const target = [...this.tabs.values()].find((tab) => tab.key === targetKey);
    if (!source || !target) return;
    const entries = [...this.tabs.entries()];
    const sourceIndex = entries.findIndex(([, tab]) => tab.key === sourceKey);
    const [moved] = entries.splice(sourceIndex, 1);
    let targetIndex = entries.findIndex(([, tab]) => tab.key === targetKey);
    if (position === 'after') targetIndex++;
    entries.splice(targetIndex, 0, moved);
    this.tabs.clear();
    for (const [key, tab] of entries) this.tabs.set(key, tab);
    this.publish();
  };
  openConsole(launch: TelnetLaunch) {
    this.consoleQueue = this.consoleQueue
      .then(async () => {
        if (this.disposed) return;
        const key = consoleKey(launch);
        const tab = [...this.tabs.values()].find(
          (candidate) => candidate.launch?.type === 'telnet' && consoleKey(candidate.launch) === key
        );
        if (!tab) {
          await this.open(launch);
          return;
        }
        await this.reconnects.get(tab.key);
        if (tab.closing || this.disposed) return;
        const previous = tab.launch;
        const endpointChanged =
          previous?.type === 'telnet' &&
          (previous.host.toLowerCase() !== launch.host.toLowerCase() || previous.port !== launch.port);
        this.publish(tab.key);
        tab.terminal.focus();
        if (tab.ended || endpointChanged) {
          await this.reconnect(tab, launch);
        } else if (tab.title !== launch.title) {
          tab.launch = launch;
          tab.title = launch.title;
          this.publish();
        }
      })
      .catch(this.report);
    return this.consoleQueue;
  }
  async open(target: string | TelnetLaunch) {
    if (this.disposed) return;
    let info: SessionInfo | undefined;
    let created: SessionTab | undefined;
    try {
      info = await this.api.openSession(target);
      if (this.disposed) {
        await this.api.closeSession(info.id);
        return;
      }
      const runtime = this.factory();
      const tab: SessionTab = { ...info, ...runtime, key: info.id, ended: false, status: 'Connecting' };
      const { terminal } = runtime;
      created = tab;
      this.tabs.set(tab.id, tab);
      // Use the configured theme and palette for serial sessions and allow devices to query them.
      // OSC 4 uses index/value pairs. OSC 10–12 contain only color values.
      for (const command of [4, 10, 11, 12]) {
        terminal.parser.registerOscHandler(
          command,
          (data) =>
            tab.kind === 'serial' &&
            data.split(';').some((value, index) => (command !== 4 || index % 2 === 1) && value !== '' && value !== '?')
        );
      }
      terminal.onData((data) => {
        if (!tab.ended && !tab.closing && tab.status === 'Connected') this.api.sendInput(tab.id, data);
      });
      this.publish(tab.key);
      return tab;
    } catch (error) {
      if (created) {
        created.closing = true;
        this.tabs.delete(created.id);
        created.terminal.dispose();
        this.publish();
      }
      if (info) {
        try {
          await this.api.closeSession(info.id);
        } catch { }
      }
      if (!this.disposed) this.report(error);
    }
  }
  async ready(tab: SessionTab) {
    if (tab.ready || tab.closing || this.disposed) return;
    tab.ready = true;
    const id = tab.id;
    try {
      await this.api.readySession(id);
    } catch (error) {
      if (this.disposed || tab.closing || tab.id !== id) return;
      this.report(error);
      await this.close(tab);
    }
  }
  async close(target: Pick<SessionView, 'key'>) {
    const tab = this.getRuntime(target.key);
    if (!tab) return;
    if (tab.closing) return;
    tab.closing = true;
    this.tabs.delete(tab.id);
    this.publish(
      this.snapshot.selected === tab.key ? [...this.tabs.values()].at(-1)?.key || null : this.snapshot.selected
    );
    tab.terminal.dispose();
    try {
      await this.api.closeSession(tab.id);
    } catch (error) {
      this.report(error);
    }
  }
  async reconnect(target: Pick<SessionView, 'key'>, consoleLaunch?: TelnetLaunch) {
    const tab = this.getRuntime(target.key);
    if (!tab || this.disposed || this.reconnects.has(tab.key)) return;
    const reconnecting = reconnectTab(
      tab,
      this.tabs,
      this.api,
      () => {
        tab.transfer = undefined;
        this.publish();
      },
      (error) => {
        this.report(error);
        this.publish();
      },
      consoleLaunch
    );
    this.reconnects.set(tab.key, reconnecting);
    this.publish();
    try {
      await reconnecting;
    } finally {
      this.reconnects.delete(tab.key);
    }
    if (!this.disposed) this.publish();
  }
  event = ({ id, event, value }: SessionEvent) => {
    const tab = this.tabs.get(id);
    if (!tab || tab.closing) return;
    if (event === 'data') {
      tab.terminal.write(typeof value === 'string' ? value : new Uint8Array(value));
      return; // Never re-render React on terminal output.
    }
    if (event === 'status') {
      const wasEnded = tab.ended;
      tab.status = value;
      tab.ended = ['Disconnected', 'Connection failed', 'Session ended'].includes(value);
      if (tab.ended && !wasEnded) tab.terminal.write(`\r\n${value}. Press Enter to reconnect.\r\n`);
    }
    if (event === 'sftp') tab.sftpAvailable = value === true;
    if (event === 'progress') {
      const previous = tab.transfer;
      tab.transfer = {
        ...value,
        updatedAt: Date.now(),
        started:
          previous && !previous.finished && previous.name === value.name && previous.direction === value.direction
            ? previous.started
            : Date.now()
      };
    }
    this.publish();
  };
  finishTransfer(tab: SessionTab, success: boolean) {
    if (this.disposed || tab.closing) return;
    const transfer = tab.transfer;
    if (!transfer) return;
    if (!success) {
      tab.transfer = undefined;
      this.publish();
      return;
    }
    tab.transfer = { ...transfer, finished: true, done: transfer.total, updatedAt: Date.now() };
    const finished = tab.transfer;
    this.publish();
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      if (!this.disposed && tab.transfer === finished) {
        tab.transfer = undefined;
        this.publish();
      }
    }, 2000);
    this.timers.add(timer);
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    for (const tab of this.tabs.values()) {
      tab.closing = true;
      tab.terminal.dispose();
      void this.api.closeSession(tab.id).catch(() => { });
    }
    this.tabs.clear();
    this.snapshot = Object.freeze({ tabs: Object.freeze([]), selected: null });
    this.listeners.clear();
  }
}
