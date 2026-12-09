import type { SessionInfo, TelnetLaunch, UTerminalApi } from '../shared/ipc';

export interface ReconnectableTab extends SessionInfo {
  ended: boolean;
  reconnecting?: boolean;
  closing?: boolean;
  status: string;
  sftpAvailable?: boolean;
  terminal: { write(data: string): void; cols: number; rows: number };
}

export async function reconnectTab<T extends ReconnectableTab>(
  tab: T,
  tabs: Map<string, T>,
  api: Pick<UTerminalApi, 'openSession' | 'closeSession' | 'readySession' | 'resize'>,
  replaced: (oldId: string) => void,
  failed: (error: unknown) => void,
  consoleLaunch?: TelnetLaunch
) {
  const launch = consoleLaunch ?? tab.launch;
  if ((!tab.ended && !consoleLaunch) || tab.reconnecting || tab.closing || !launch) return;
  tab.reconnecting = true;
  const oldId = tab.id;
  tab.terminal.write('\r\nReconnecting...\r\n');
  try {
    const info = await api.openSession(launch.type === 'connection' ? launch.connectionId : launch);
    if (tab.closing || tabs.get(oldId) !== tab) {
      await api.closeSession(info.id);
      return;
    }
    // Preserve tab order, terminal instance and scrollback when replacing the session key.
    const entries = [...tabs.entries()];
    Object.assign(tab, info, { ended: false, status: 'Connecting', sftpAvailable: false });
    tabs.clear();
    for (const [id, existing] of entries) tabs.set(id === oldId ? tab.id : id, existing);
    replaced(oldId);
    if (consoleLaunch) await api.closeSession(oldId);
    if (tab.closing || tabs.get(tab.id) !== tab) return;
    await api.readySession(tab.id);
    if (!tab.closing && tabs.get(tab.id) === tab)
      api.resize(tab.id, tab.terminal.cols, tab.terminal.rows);
  } catch (error) {
    if (!tab.closing && tabs.get(tab.id) === tab) {
      if (tab.id !== oldId) {
        try { await api.closeSession(tab.id); } catch { }
      }
      if (tab.ended || tab.id !== oldId) {
        tab.status = 'Connection failed';
        tab.ended = true;
        tab.launch = launch;
        tab.terminal.write('\r\nReconnection failed. Press Enter to reconnect.\r\n');
      }
      failed(error);
    }
  } finally {
    tab.reconnecting = false;
  }
}
