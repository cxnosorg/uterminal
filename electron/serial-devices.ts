import { readdir } from 'node:fs/promises';
import { SerialPort } from 'serialport';

type SerialDevice = { path: string; manufacturer?: string };

export function preferMacCalloutDevices(ports: SerialDevice[], calloutPaths: ReadonlySet<string>) {
  const devices = new Map<string, string>();
  for (const port of ports) {
    let path = port.path;
    // The native binding reports dial-in paths. Connections initiated here prefer callout paths.
    if (path.startsWith('/dev/tty.')) {
      const calloutPath = path.replace('/dev/tty.', '/dev/cu.');
      if (calloutPaths.has(calloutPath)) path = calloutPath;
    }
    devices.set(path, devices.get(path) || port.manufacturer || '');
  }
  return Array.from(devices, ([path, manufacturer]) => ({ path, manufacturer }));
}

export async function listSerialDevices() {
  const ports = await SerialPort.list();
  if (process.platform !== 'darwin') {
    return ports.map((port) => ({ path: port.path, manufacturer: port.manufacturer || '' }));
  }
  const entries = await readdir('/dev', { withFileTypes: true });
  const calloutPaths = new Set(
    entries.filter((entry) => entry.name.startsWith('cu.') && entry.isCharacterDevice()).map((entry) => `/dev/${entry.name}`)
  );
  return preferMacCalloutDevices(ports, calloutPaths);
}
