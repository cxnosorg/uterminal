import { useState } from 'react';
import type { UiConnection, UiSettings, UTerminalApi } from '../../shared/ipc';
import type { SessionStore, SessionView } from '../session-store';
import type { MenuState } from './menu.types';
import { Icon } from './icons';
import { Connections } from './connections';
import { SftpPanel } from './sftp';
export function Sidebar({
  api,
  connections,
  settings,
  version,
  tabs,
  selected,
  sessions,
  report,
  showMenu,
  edit,
  searchTerminal
}: {
  api: UTerminalApi;
  connections: UiConnection[];
  settings: UiSettings | null;
  version: string;
  tabs: readonly SessionView[];
  selected: string | null;
  sessions: SessionStore;
  report: (error: unknown) => void;
  showMenu: (menu: MenuState) => void;
  edit: (connection: Partial<UiConnection> | null) => void;
  searchTerminal?: () => void;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [side, setSide] = useState<'connections' | 'sftp'>('connections');
  const selectedTab = tabs.find((tab) => tab.key === selected);
  const canSftp = !!(
    selectedTab?.kind === 'ssh' &&
    selectedTab.status === 'Connected' &&
    selectedTab.sftpAvailable &&
    !selectedTab.ended
  );
  const currentSide = canSftp ? side : 'connections';
  const maximize = () => void api.toggleMaximize().catch(report);
  const open = (id: string) => {
    void sessions.open(id);
  };
  return (
    <aside className={'sidebar' + (collapsed ? ' collapsed' : '')}>
      <div className="sidebar-header">
        <div id="sidebar-zoom-strip" aria-hidden="true" onDoubleClick={maximize} />
        <div className="brand" onDoubleClick={maximize}>
          <span className="brand-icon">&gt;_</span>
          <strong>UTerminal</strong>
        </div>
        <button
          id="sidebar-toggle"
          type="button"
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-expanded={!collapsed}
          aria-controls="sidebar-content"
          onClick={() => setCollapsed(!collapsed)}
        >
          <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
            <rect x="3" y="4" width="18" height="16" rx="2" />
            <path d="M9 4v16" />
            <path className="sidebar-icon-panel" d="M4 5h4v14H4z" />
          </svg>
        </button>
      </div>
      <div id="sidebar-content" className="sidebar-content">
        <nav className={'side-tabs' + (canSftp ? '' : ' single')} role="tablist" aria-label="Connections and SFTP">
          <button
            role="tab"
            className={currentSide === 'connections' ? 'active' : ''}
            aria-selected={currentSide === 'connections'}
            aria-controls="connections-panel"
            onClick={() => setSide('connections')}
          >
            <Icon name="connections" />
            <span>Connections</span>
          </button>
          {canSftp && (
            <button
              role="tab"
              className={currentSide === 'sftp' ? 'active' : ''}
              aria-selected={currentSide === 'sftp'}
              aria-controls="sftp-panel"
              onClick={() => setSide('sftp')}
            >
              <Icon name="sftp" />
              <span>SFTP</span>
            </button>
          )}
        </nav>
        <section id="connections-panel" className={'side-panel' + (currentSide !== 'connections' ? ' hidden' : '')}>
          <Connections
            connections={connections}
            open={open}
            edit={edit}
            remove={(id) => api.deleteConnection(id)}
            showMenu={showMenu}
          />
        </section>
        <section id="sftp-panel" className={'side-panel' + (currentSide !== 'sftp' ? ' hidden' : '')}>
          {tabs
            .filter((tab) => tab.kind === 'ssh')
            .map((tab) => (
              <SftpPanel
                key={tab.id}
                tab={sessions.getRuntime(tab.key)!}
                state={tab}
                active={currentSide === 'sftp' && selected === tab.key && !collapsed}
                sessions={sessions}
                report={report}
                showMenu={showMenu}
              />
            ))}
        </section>
        <div className="sidebar-footer">
          <div className="footer-line" />
          <div className="footer-actions">
            <button
              id="settings-button"
              type="button"
              title="Settings"
              aria-label="Settings"
              onClick={() => void api.openSettings().catch(report)}
            >
              <Icon name="settings" />
            </button>
            <button
              id="theme-button"
              type="button"
              title="Toggle light/dark mode"
              aria-label="Toggle light/dark mode"
              disabled={!settings}
              onClick={() =>
                void api.updateSettings({ theme: settings?.effectiveTheme === 'dark' ? 'light' : 'dark' }).catch(report)
              }
            >
              <Icon name={settings?.effectiveTheme === 'dark' ? 'moon' : 'sun'} />
              <span className="switch" aria-hidden="true">
                <span />
              </span>
            </button>
            <button
              id="terminal-search-button"
              type="button"
              title="Search terminal output"
              aria-label="Search terminal output"
              disabled={!searchTerminal}
              onClick={searchTerminal}
            >
              <Icon name="search" />
            </button>
            <span className="spacer" />
            <span id="app-version">{version && 'v' + version}</span>
          </div>
        </div>
      </div>
    </aside>
  );
}
