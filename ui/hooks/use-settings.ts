import { useCallback, useEffect, useRef, useState } from 'react';
import type { SettingsApi, UiSettings } from '../../shared/ipc';
import type { Settings } from '../../shared/models';
import { errorMessage } from '../lib/errors';

export function useSettings(api: SettingsApi) {
  const [settings, setSettings] = useState<UiSettings | null>(null);
  const [error, setError] = useState('');
  const lifecycle = useRef(0);
  const revision = useRef(0);
  const confirmed = useRef<UiSettings | null>(null);
  useEffect(() => {
    const generation = ++lifecycle.current;
    let received = false;
    const off = api.onSettings((value) => {
      received = true;
      if (lifecycle.current !== generation) return;
      confirmed.current = value;
      setSettings(value);
    });
    api
      .initSettings()
      .then((value) => {
        if (lifecycle.current !== generation || received) return;
        confirmed.current = value;
        setSettings(value);
      })
      .catch((error) => {
        if (lifecycle.current === generation) setError(errorMessage(error));
      });
    return () => {
      lifecycle.current = generation + 1;
      off();
    };
  }, [api]);
  const update = useCallback(
    async (patch: Partial<Settings>) => {
      const generation = lifecycle.current;
      const request = ++revision.current;
      setSettings((previous) => (previous ? { ...previous, ...patch } : previous));
      try {
        const value = await api.updateSettings(patch);
        if (generation !== lifecycle.current || request !== revision.current) return;
        confirmed.current = value;
        setSettings(value);
        setError('');
      } catch (error) {
        if (generation !== lifecycle.current || request !== revision.current) return;
        setSettings(confirmed.current);
        setError(errorMessage(error));
      }
    },
    [api]
  );
  return { settings, error, update };
}
