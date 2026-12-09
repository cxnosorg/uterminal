import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import type { UiConnection, UTerminalApi } from '../shared/ipc';
import type { TerminalFactory } from './session-store';
import { Sidebar } from './components/sidebar';
import { SessionTabs } from './components/session-tabs';
import { ConnectionEditor } from './components/connection-editor';
import { Authentication } from './components/authentication';
import { TerminalPane } from './components/terminal';
import { TerminalSearch, type TerminalSearchHandle } from './components/terminal-search';
import { ContextMenu } from './components/context-menu';
import type { MenuState } from './components/menu.types';
import { useApplication } from './hooks/use-application';
import { useToast } from './hooks/use-toast';
export function App({ api, createTerminal }: { api: UTerminalApi; createTerminal: TerminalFactory }) {
  const { toast, report } = useToast();
  const { settings, connections, version, sessions, tabs, selected } = useApplication(api, createTerminal, report);
  const [editor, setEditor] = useState<{ connection: Partial<UiConnection> | null } | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const search = useRef<TerminalSearchHandle>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const selectedTab = tabs.find((tab) => tab.key === selected);
  const handleCommand = useEffectEvent((command: string) => {
    if (command === 'new-connection') setEditor({ connection: null });
    if (command === 'close-tab' && selectedTab) void sessions.close(selectedTab);
    if ((command === 'font-up' || command === 'font-down') && settings)
      void api.updateSettings({ fontSize: settings.fontSize + (command === 'font-up' ? 1 : -1) }).catch(report);
  });
  useEffect(() => api.onCommand(handleCommand), [api]);
  const maximize = () => void api.toggleMaximize().catch(report);
  const open = (id: string) => {
    void sessions.open(id);
  };
  return (
    <>
      <div id="app">
        <Sidebar
          api={api}
          connections={connections}
          settings={settings}
          version={version}
          tabs={tabs}
          selected={selected}
          sessions={sessions}
          report={report}
          showMenu={setMenu}
          edit={(connection) => setEditor({ connection })}
          searchTerminal={settings && selectedTab ? () => search.current?.open() : undefined}
        />
        <main className="workspace">
          {!tabs.length && <div id="window-zoom-strip" aria-hidden="true" onDoubleClick={maximize} />}
          <SessionTabs tabs={tabs} selected={selected} sessions={sessions} onMaximize={maximize} />
          <div id="terminal-host" className="terminal-host">
            {settings &&
              tabs.map((tab) => (
                <TerminalPane
                  key={tab.key}
                  tab={sessions.getRuntime(tab.key)!}
                  state={tab}
                  active={selected === tab.key}
                  settings={settings}
                  sessions={sessions}
                  showMenu={setMenu}
                  report={report}
                />
              ))}
            {settings && selectedTab && (
              <TerminalSearch
                key={selectedTab.key}
                ref={search}
                tab={sessions.getRuntime(selectedTab.key)!}
                platform={settings.platform}
              />
            )}
          </div>
        </main>
      </div>
      {editor && (
        <ConnectionEditor connection={editor.connection} api={api} onClose={() => setEditor(null)} onConnect={open} />
      )}
      <Authentication api={api} />
      {menu && <ContextMenu menu={menu} close={closeMenu} report={report} />}
      {toast && (
        <div className="toast" role="alert">
          {toast.message}
        </div>
      )}
    </>
  );
}
