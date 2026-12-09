import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { ConnectionInput, ConnectionKind } from '../../shared/models';
import type { UiConnection, UTerminalApi } from '../../shared/ipc';
import { Modal } from './modal';
import { errorMessage } from '../lib/errors';

// glibc termios rates from 9600 through the application's 3000000 limit.
const SERIAL_BAUD_RATES = [
  9600, 14400, 19200, 28800, 33600, 38400, 57600, 76800, 115200, 153600, 230400, 307200, 460800, 500000, 576000, 614400,
  921600, 1000000, 1152000, 1500000, 2000000, 2500000, 3000000
];

export function ConnectionEditor({
  connection,
  api,
  onClose,
  onConnect
}: {
  connection: Partial<UiConnection> | null;
  api: UTerminalApi;
  onClose: () => void;
  onConnect: (id: string) => void;
}) {
  const [draft, setDraft] = useState<ConnectionInput>(() => ({
    kind: 'ssh',
    name: '',
    group: 'Default',
    host: '',
    port: 22,
    username: '',
    identityFile: '',
    device: '',
    dataBits: 8,
    stopBits: 1,
    parity: 'none',
    flowControl: 'none',
    note: '',
    ...connection,
    baud: connection?.baud ?? 115200,
    rememberPassword: !!connection?.hasPassword,
    password: ''
  }));
  const [devices, setDevices] = useState<Array<{ path: string; manufacturer: string }>>([]);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const [error, setError] = useState('');
  const hasSupportedBaudRate = SERIAL_BAUD_RATES.includes(draft.baud);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (draft.kind !== 'serial') return;
    let cancelled = false;
    setLoading(true);
    api
      .listSerial()
      .then((value) => {
        if (!cancelled) setDevices(value);
      })
      .catch((e) => {
        if (!cancelled) setError(errorMessage(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [api, draft.kind, refresh]);
  const change = (key: keyof ConnectionInput, value: string | number | boolean) =>
    setDraft((old) => ({ ...old, [key]: value }));
  const input = (name: keyof ConnectionInput, type = 'text', placeholder = '') => (
    <input
      name={name}
      autoFocus={name === 'name'}
      type={type}
      min={name === 'port' ? 1 : undefined}
      max={name === 'port' ? 65535 : undefined}
      autoComplete={type === 'password' ? 'new-password' : undefined}
      value={String(draft[name] ?? '')}
      placeholder={placeholder}
      onChange={(e) => change(name, type === 'number' ? Number(e.target.value) : e.target.value)}
    />
  );
  const select = (name: keyof ConnectionInput, options: Array<string | number>) => (
    <select
      name={name}
      value={String(draft[name])}
      onChange={(e) => change(name, ['dataBits', 'stopBits'].includes(name) ? Number(e.target.value) : e.target.value)}
    >
      {options.map((option) => (
        <option key={option} value={option}>
          {option}
        </option>
      ))}
    </select>
  );
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const connect = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('data-action') === 'connect';
    setBusy(true);
    setError('');
    try {
      const saved = await api.saveConnection(draft);
      if (!alive.current) return;
      onClose();
      if (connect) onConnect(saved.id);
    } catch (e) {
      if (alive.current) setError(errorMessage(e));
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  return (
    <Modal id="editor-dialog" onClose={onClose}>
      <form id="editor-form" onSubmit={save}>
        <div className="dialog-head">
          <h2>{connection?.id ? 'Edit connection' : 'New connection'}</h2>
          <button type="button" className="close" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
        <div className="kind-picker">
          {(['ssh', 'telnet', 'serial'] as ConnectionKind[]).map((kind) => (
            <button
              type="button"
              key={kind}
              className={draft.kind === kind ? 'active' : ''}
              onClick={() =>
                setDraft((old) => ({
                  ...old,
                  kind,
                  port: !connection?.id && kind !== 'serial' ? (kind === 'ssh' ? 22 : 23) : old.port
                }))
              }
            >
              {kind.toUpperCase()}
            </button>
          ))}
        </div>
        <div className="fields">
          <div className="grid">
            <label>Name{input('name')}</label>
            <label>Group{input('group')}</label>
          </div>
          {draft.kind !== 'serial' && (
            <div id="network-fields" className="grid">
              <label>Host{input('host')}</label>
              <label>Port{input('port', 'number')}</label>
              {draft.kind === 'ssh' && (
                <>
                  <label className="wide">Username{input('username')}</label>
                  <label className="checkbox wide">
                    <input
                      type="checkbox"
                      checked={!!draft.rememberPassword}
                      onChange={(e) => change('rememberPassword', e.target.checked)}
                    />
                    Remember password
                  </label>
                  {draft.rememberPassword && (
                    <label className="wide">
                      Password
                      {input(
                        'password',
                        'password',
                        connection?.hasPassword ? 'Leave blank to keep saved password' : ''
                      )}
                    </label>
                  )}
                  <div className="identity-field wide">
                    <label htmlFor="identity-file">Identity file</label>
                    <div className="inline">
                      <input
                        id="identity-file"
                        value={draft.identityFile || ''}
                        onChange={(e) => change('identityFile', e.target.value)}
                      />
                      <button
                        type="button"
                        disabled={browsing}
                        onClick={async () => {
                          setBrowsing(true);
                          try {
                            const file = await api.chooseIdentityFile(draft.identityFile || '');
                            if (alive.current && file) change('identityFile', file);
                          } catch (e) {
                            if (alive.current) setError(errorMessage(e));
                          } finally {
                            if (alive.current) setBrowsing(false);
                          }
                        }}
                      >
                        Browse…
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
          {draft.kind === 'serial' && (
            <div id="serial-fields" className="grid">
              <div className="serial-device wide">
                <label htmlFor="serial-device">Device</label>
                <div className="inline">
                  <select
                    id="serial-device"
                    value={draft.device || ''}
                    onChange={(e) => change('device', e.target.value)}
                  >
                    <option value="">
                      {loading
                        ? 'Loading devices…'
                        : devices.length
                          ? 'Select a serial device'
                          : 'No serial devices found'}
                    </option>
                    {devices.map((device) => (
                      <option key={device.path} value={device.path}>
                        {device.path}
                        {device.manufacturer ? ` (${device.manufacturer})` : ''}
                      </option>
                    ))}
                    {draft.device && !devices.some((device) => device.path === draft.device) && (
                      <option value={draft.device}>{draft.device} (unavailable)</option>
                    )}
                  </select>
                  <button type="button" disabled={loading} onClick={() => setRefresh((n) => n + 1)}>
                    Refresh
                  </button>
                </div>
              </div>
              <label>
                Baud rate
                <select
                  name="baud"
                  required
                  value={hasSupportedBaudRate ? String(draft.baud) : ''}
                  onChange={(event) => change('baud', Number(event.target.value))}
                >
                  {!hasSupportedBaudRate && (
                    <option value="" disabled>
                      Select a baud rate
                    </option>
                  )}
                  {SERIAL_BAUD_RATES.map((rate) => (
                    <option key={rate} value={rate}>
                      {rate}
                    </option>
                  ))}
                </select>
              </label>
              <label>Data bits{select('dataBits', [5, 6, 7, 8])}</label>
              <label>Stop bits{select('stopBits', [1, 2])}</label>
              <label>Parity{select('parity', ['none', 'even', 'odd'])}</label>
              <label>Flow control{select('flowControl', ['none', 'hardware', 'software'])}</label>
            </div>
          )}
          <label>Notes{input('note', 'text', 'Optional')}</label>
        </div>
        {error && (
          <div className="error" role="alert">
            {error}
          </div>
        )}
        <div className="dialog-actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <span className="spacer" />
          <button type="submit" disabled={busy}>
            Save
          </button>
          <button type="submit" data-action="connect" className="accent" disabled={busy}>
            Save and connect
          </button>
        </div>
      </form>
    </Modal>
  );
}
