import { useEffect, useRef } from 'react';
import type { SessionStore, SessionTab, SessionView } from '../session-store';
import type { UiSettings } from '../../shared/ipc';
import type { MenuState } from './menu.types';
import { resolveTerminalTheme } from '../terminal-color-schemes';

export function TerminalPane({
  tab,
  state,
  active,
  settings,
  sessions,
  showMenu,
  report
}: {
  tab: SessionTab;
  state: SessionView;
  active: boolean;
  settings: UiSettings;
  sessions: SessionStore;
  showMenu: (menu: MenuState) => void;
  report: (error: unknown) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    sessions.configure(state.key, settings);
  }, [settings, state.key, sessions]);
  useEffect(() => {
    const pane = container.current;
    try {
      if (!tab.terminal.element) tab.terminal.open(pane);
      else pane.append(tab.terminal.element);
      void sessions.ready(tab);
    } catch (error) {
      report(error);
      void sessions.close(tab);
    }
    // Terminal disposal belongs to the session store, not an effect cleanup.
  }, [tab, sessions, report]);
  useEffect(() => {
    if (!active) return;
    let frame = 0;
    const fit = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (tab.closing || !container.current?.clientHeight) return;
        tab.fit.fit();
        sessions.api.resize(tab.id, tab.terminal.cols, tab.terminal.rows);
      });
    };
    fit();
    if (!document.activeElement?.closest('[role="tab"], .terminal-search')) tab.terminal.focus();
    const observer = new ResizeObserver(fit);
    observer.observe(container.current);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [active, tab, state.id, settings, sessions]);
  useEffect(() => {
    const terminal = tab.terminal;
    terminal.attachCustomKeyEventHandler((event) => {
      if (tab.ended && event.key === 'Enter') {
        event.preventDefault();
        if (event.type === 'keydown' && !event.repeat) void sessions.reconnect(tab);
        return false;
      }
      const shortcut = (event.ctrlKey && event.shiftKey) || (settings.platform === 'darwin' && event.metaKey);
      if (shortcut && ['c', 'v'].includes(event.key.toLowerCase())) {
        event.preventDefault();
        if (event.type === 'keydown') {
          if (event.key.toLowerCase() === 'c' && terminal.hasSelection())
            void sessions.api.writeClipboard(terminal.getSelection()).catch(report);
          if (event.key.toLowerCase() === 'v')
            void sessions.api
              .readClipboard()
              .then((text) => {
                if (text && !tab.ended && !tab.closing) terminal.paste(text);
              })
              .catch(report);
        }
        return false;
      }
      return true;
    });
    return () => {
      if (!tab.closing) terminal.attachCustomKeyEventHandler(() => true);
    };
  }, [settings.platform, tab, sessions, report]);
  return (
    <div
      ref={container}
      id={'terminal-' + state.key}
      role="tabpanel"
      aria-label={state.title}
      aria-labelledby={'tab-' + state.key}
      aria-hidden={!active}
      className={'terminal-pane' + (active ? ' active' : '')}
      style={{
        backgroundColor: resolveTerminalTheme(
          settings.terminalColorScheme, settings.terminalPalette, settings.effectiveTheme
        ).background
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        const terminal = tab.terminal;
        const selection = terminal.getSelection();
        showMenu({
          x: event.clientX,
          y: event.clientY,
          // xterm focuses its textarea on right-click, which would give the menu a visible focus ring.
          focusVisible: event.button === 2 ? false : undefined,
          after: () => {
            if (!tab.closing) terminal.focus();
          },
          actions: [
            { label: 'Copy', disabled: !selection, run: () => sessions.api.writeClipboard(selection) },
            {
              label: 'Copy All',
              run: () => {
                terminal.selectAll();
                const text = terminal.getSelection();
                terminal.clearSelection();
                return sessions.api.writeClipboard(text);
              }
            },
            {
              label: 'Paste',
              disabled: tab.ended,
              run: async () => {
                const text = await sessions.api.readClipboard();
                if (!tab.ended && !tab.closing) terminal.paste(text);
              }
            },
            { label: 'Clear Screen', run: () => terminal.clear() },
            { label: 'Reset', run: () => terminal.reset() }
          ]
        });
      }}
    />
  );
}
