import { useState } from 'react';
import type { UiConnection } from '../../shared/ipc';
import { sortConnections } from '../connection-sort';
import { Icon } from './icons';
import type { MenuState } from './menu.types';
export function Connections({
  connections,
  open,
  edit,
  remove,
  showMenu
}: {
  connections: UiConnection[];
  open: (id: string) => void;
  edit: (value: (Partial<UiConnection> & { duplicateFromId?: string }) | null) => void;
  remove: (id: string) => Promise<unknown>;
  showMenu: (menu: MenuState) => void;
}) {
  const [search, setSearch] = useState('');
  const filtered = sortConnections(
    connections.filter((c) =>
      [c.name, c.host, c.device, c.group].join(' ').toLowerCase().includes(search.trim().toLowerCase())
    )
  );
  const groups = [...new Set(filtered.map((c) => c.group || 'Default'))].sort((a, b) => a.localeCompare(b, 'en'));
  return (
    <>
      <div className="search">
        <span>⌕</span>
        <input
          aria-label="Search connections"
          placeholder="Search connections…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      <div className="list-heading">
        <button id="new-connection" onClick={() => edit(null)}>
          ＋ New connection
        </button>
      </div>
      <div className="connection-list">
        {groups.map((group) => (
          <div key={group}>
            <div className="group-title">
              <Icon name="folder" className="file-icon folder" />
              <span>{group}</span>
            </div>
            {filtered
              .filter((c) => (c.group || 'Default') === group)
              .map((connection) => (
                <button
                  key={connection.id}
                  className="connection-item"
                  onClick={() => open(connection.id)}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    showMenu({
                      x: event.clientX,
                      y: event.clientY,
                      actions: [
                        { label: 'Open in new tab', run: () => open(connection.id) },
                        { label: 'Edit', run: () => edit(connection) },
                        {
                          label: 'Duplicate',
                          run: () =>
                            edit({
                              ...connection,
                              id: undefined,
                              duplicateFromId: connection.id,
                              name: (connection.name || connection.host || connection.device) + ' copy',
                              hasPassword: connection.hasPassword
                            })
                        },
                        {
                          label: 'Delete',
                          run: () => {
                            if (
                              confirm(`Delete connection "${connection.name || connection.host || connection.device}"?`)
                            )
                              return remove(connection.id);
                          }
                        }
                      ]
                    });
                  }}
                >
                  <Icon name={connection.kind} className="kind-icon" />
                  <span className="identity">
                    <strong>{connection.name || connection.host || connection.device}</strong>
                    <small>
                      {connection.kind === 'serial'
                        ? `${connection.device} · ${connection.baud}`
                        : `${connection.username ? connection.username + '@' : ''}${connection.host}:${connection.port}`}
                    </small>
                  </span>
                </button>
              ))}
          </div>
        ))}
      </div>
    </>
  );
}
