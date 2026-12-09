import type { UiConnection } from '../shared/ipc';

const kindOrder: Record<UiConnection['kind'], number> = { ssh: 0, telnet: 1, serial: 2 };

export function sortConnections(connections: readonly UiConnection[]): UiConnection[] {
  return [...connections].sort((a, b) =>
    kindOrder[a.kind] - kindOrder[b.kind] ||
    (a.name || a.host || a.device).localeCompare(b.name || b.host || b.device, 'en', { sensitivity: 'base' }) ||
    a.id.localeCompare(b.id)
  );
}
