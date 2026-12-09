import { useEffect, useState, useSyncExternalStore } from 'react';
import type { UiConnection, UiSettings, UTerminalApi } from '../../shared/ipc';
import { SessionStore, type TerminalFactory } from '../session-store';
import { useAppearance } from './use-appearance';

export function useApplication(api: UTerminalApi, factory: TerminalFactory, report: (error: unknown) => void) {
  const [settings, setSettings] = useState<UiSettings | null>(null);
  const [connections, setConnections] = useState<UiConnection[]>([]);
  const [version, setVersion] = useState('');
  const [sessions] = useState(() => new SessionStore(api, factory, report));
  const snapshot = useSyncExternalStore(sessions.subscribe, sessions.getSnapshot);
  useAppearance(settings);
  useEffect(() => {
    const release = sessions.retain();
    let alive = true,
      receivedConnections = false,
      receivedSettings = false;
    const offConnections = api.onConnections((value) => {
      receivedConnections = true;
      if (alive) setConnections(value);
    });
    const offSettings = api.onSettings((value) => {
      receivedSettings = true;
      if (alive) setSettings(value);
    });
    const offSessions = api.onSessions(sessions.event);
    const takeConsoleLaunches = () => {
      void api.takeConsoleLaunches()
        .then((launches) => {
          for (const launch of launches) void sessions.openConsole(launch);
        })
        .catch((error) => {
          if (alive) report(error);
        });
    };
    const offConsoleLaunch = api.onConsoleLaunch(takeConsoleLaunches);
    takeConsoleLaunches();
    api
      .init()
      .then((initial) => {
        if (!alive) return;
        if (!receivedConnections) setConnections(initial.connections);
        if (!receivedSettings) setSettings(initial.settings);
        setVersion(initial.version);
      })
      .catch((error) => {
        if (alive) report(error);
      });
    return () => {
      alive = false;
      offConnections();
      offSettings();
      offSessions();
      offConsoleLaunch();
      release();
    };
  }, [api, sessions, report]);
  return { settings, connections, version, sessions, ...snapshot };
}
