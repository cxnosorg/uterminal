import { useCallback, useEffect, useRef, useState } from 'react';
import type { RemoteFile, RemoteListing } from '../../shared/ipc';
import type { SessionStore, SessionTab, SessionView } from '../session-store';
import { Icon } from './icons';
import { Modal } from './modal';
import { formatDate, formatSize } from '../lib/format';
import type { MenuState } from './menu.types';

function fileTooltip(file: RemoteFile): string {
  if (file.isDirectory) return '';
  return [file.name, formatSize(file.size), formatDate(file.mtime)].filter(Boolean).join('\n');
}

export function SftpPanel({
  tab,
  state,
  active,
  sessions,
  report,
  showMenu
}: {
  tab: SessionTab;
  state: SessionView;
  active: boolean;
  sessions: SessionStore;
  report: (error: unknown) => void;
  showMenu: (menu: MenuState) => void;
}) {
  const id = state.id;
  const api = sessions.api;
  const [listing, setListing] = useState<RemoteListing | null>(null);
  const [path, setPath] = useState('');
  const [selected, setSelected] = useState<RemoteFile | null>(null);
  const [hidden, setHidden] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [folder, setFolder] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [transferring, setTransferring] = useState(false);
  const request = useRef(0);
  const currentPath = useRef('.');
  const available = state.status === 'Connected' && state.sftpAvailable && !state.ended;
  useEffect(() => {
    const requests = request;
    return () => {
      requests.current++;
    };
  }, []);
  const refresh = useCallback(
    async (target?: string) => {
      if (!available || tab.closing || tab.id !== id) return;
      const token = ++request.current;
      try {
        const value = await api.listRemote(id, target || currentPath.current);
        if (token !== request.current || tab.closing || tab.id !== id) return;
        currentPath.current = value.path;
        setListing(value);
        setPath(value.path);
        setSelected(null);
      } catch (error) {
        if (token === request.current && !tab.closing) report(error);
      }
    },
    [api, available, id, report, tab]
  );
  useEffect(() => {
    if (active) void refresh();
  }, [active, refresh]);
  const remove = async (file: RemoteFile | null) => {
    if (
      !file ||
      !available ||
      tab.closing ||
      tab.id !== id ||
      !confirm(`Delete remote ${file.isDirectory ? 'folder' : 'file'} "${file.name}"?`)
    )
      return;
    await api.deleteRemote(id, file.path);
    await refresh();
  };
  const download = async (file: RemoteFile) => {
    if (tab.closing || tab.id !== id) return;
    let success = false;
    setTransferring(true);
    try {
      success = Boolean(await api.download(id, file.path));
    } finally {
      setTransferring(false);
      if (tab.id === id) sessions.finishTransfer(tab, success);
    }
  };
  const progress = state.transfer;
  const percent = progress
    ? progress.total
      ? Math.min(100, Math.round((progress.done / progress.total) * 100))
      : progress.finished
        ? 100
        : undefined
    : 0;
  return (
    <div className={'sftp-toolbar' + (active ? '' : ' hidden')}>
      <div className="sftp-title">
        <Icon name="sftp" />
        <strong>{state.title}</strong>
        <small>SFTP</small>
      </div>
      <div className="path-row">
        <input
          aria-label="Remote path"
          value={path}
          onChange={(e) => setPath(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void refresh(path);
          }}
        />
      </div>
      <div className="file-actions">
        <button title="New folder" aria-label="New folder" disabled={!listing} onClick={() => setFolder('')}>
          <Icon name="folder-add" />
        </button>
        <button
          title="Delete selected item"
          aria-label="Delete selected item"
          disabled={!selected}
          onClick={() => void remove(selected).catch(report)}
        >
          <Icon name="trash" />
        </button>
        <button
          className="sftp-hidden"
          title={hidden ? 'Hide hidden files' : 'Show hidden files'}
          aria-label={hidden ? 'Hide hidden files' : 'Show hidden files'}
          aria-pressed={hidden}
          onClick={() => setHidden(!hidden)}
        >
          <Icon name={hidden ? 'eye-off' : 'eye'} />
        </button>
        <button title="Refresh files" aria-label="Refresh files" onClick={() => void refresh()}>
          <Icon name="refresh" />
        </button>
      </div>
      <div
        className={'sftp-files' + (dragging ? ' drag-over' : '')}
        onDragEnter={(e) => {
          e.preventDefault();
          if (e.dataTransfer.types.includes('Files')) setDragging(true);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false);
        }}
        onDrop={async (e) => {
          e.preventDefault();
          setDragging(false);
          if (!listing || transferring || !available) return;
          const files = Array.from(e.dataTransfer.files);
          let success = false,
            attempted = false;
          setTransferring(true);
          try {
            for (const file of files) {
              if (tab.closing || tab.id !== id) break;
              if (
                listing.files.some((entry) => entry.name === file.name) &&
                !confirm(`Overwrite remote file "${file.name}"?`)
              )
                continue;
              attempted = true;
              await api.uploadFile(id, listing.path, file);
            }
            success = true;
            if (attempted) await refresh();
          } catch (error) {
            report(error);
          } finally {
            setTransferring(false);
            if (attempted && tab.id === id) sessions.finishTransfer(tab, success);
          }
        }}
      >
        {listing && listing.path !== '/' && (
          <button
            className="file-row"
            onClick={() => void refresh(listing.path.substring(0, listing.path.lastIndexOf('/')) || '/')}
          >
            <Icon name="folder" className="file-icon folder" />
            <span className="name">..</span>
          </button>
        )}
        {listing?.files
          .filter((file) => hidden || !file.name.startsWith('.'))
          .map((file) => (
            <button
              key={file.path}
              title={fileTooltip(file) || undefined}
              className={'file-row' + (selected?.path === file.path ? ' selected' : '')}
              onClick={() => setSelected(file)}
              onDoubleClick={() => {
                if (file.isDirectory) void refresh(file.path);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                setSelected(file);
                showMenu({
                  x: e.clientX,
                  y: e.clientY,
                  actions: [
                    file.isDirectory
                      ? { label: 'Open', run: () => refresh(file.path) }
                      : { label: 'Download', disabled: transferring, run: () => download(file) },
                    { label: 'Delete', run: () => remove(file) }
                  ]
                });
              }}
            >
              <Icon
                name={file.isDirectory ? 'folder' : 'file'}
                className={'file-icon' + (file.isDirectory ? ' folder' : '')}
              />
              <span className="name">{file.name}</span>
              {file.isSymlink && <span className="symlink-marker">↗</span>}
              {!file.isDirectory && <span className="size">{formatSize(file.size)}</span>}
            </button>
          ))}
      </div>
      {progress && (
        <div className="sftp-progress">
          <div className="transfer-heading">
            <strong>
              {progress.finished ? 'Completed' : progress.direction === 'upload' ? 'Uploading' : 'Downloading'}:{' '}
              {progress.name}
            </strong>
            <span>{percent === undefined ? '' : percent + '%'}</span>
          </div>
          <progress max={100} value={percent} aria-label="File transfer progress" />
          <div className="transfer-details">
            {formatSize(progress.done)} / {formatSize(progress.total)} ·{' '}
            {formatSize(progress.done / Math.max((progress.updatedAt - progress.started) / 1000, 0.1))}/s
          </div>
        </div>
      )}
      {folder !== null && (
        <Modal id="name-dialog" className="small-dialog" onClose={() => setFolder(null)}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const name = folder.trim();
              if (!listing || creating || !name || ['.', '..'].includes(name) || /[/\\]/.test(name)) return;
              setCreating(true);
              try {
                await api.mkdirRemote(id, (listing.path === '/' ? '' : listing.path) + '/' + name);
                setFolder(null);
                await refresh();
              } catch (error) {
                report(error);
              } finally {
                setCreating(false);
              }
            }}
          >
            <h2>New remote folder</h2>
            <input
              autoFocus
              aria-label="Folder name"
              placeholder="Folder name"
              value={folder}
              onChange={(e) => setFolder(e.target.value)}
            />
            <div className="dialog-actions">
              <button type="button" onClick={() => setFolder(null)}>
                Cancel
              </button>
              <span className="spacer" />
              <button type="submit" className="accent" disabled={creating}>
                Create
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
