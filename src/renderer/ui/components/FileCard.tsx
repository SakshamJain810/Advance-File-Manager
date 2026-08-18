import { useEffect, useRef, useState } from 'react';
import type { FileEntry } from '../../../shared/types';
import { explorerController } from '../../controllers/explorerController';
import { useExplorerStore } from '../../store/explorerStore';
import { useFavoritesStore } from '../../store/favoritesStore';
import { useViewStore } from '../../store/viewStore';
import { filesystemService } from '../../services/filesystemService';
import { displayName } from '../entryDisplay';
import { FileEntryIcon, StarIcon } from './icons';
import { semClass } from './tokens';
import { formatBytesShort } from './StorageBar';
import { RASTER_IMAGE_EXTS } from '../../../shared/fileCategories';

/** Real image thumbnail, loaded async so rendering never blocks on I/O. */
function useThumbnail(entry: FileEntry): string | null {
  const [thumb, setThumb] = useState<string | null>(null);
  useEffect(() => {
    if (entry.kind !== 'file') return;
    const dot = entry.name.lastIndexOf('.');
    const ext = dot > 0 ? entry.name.slice(dot + 1).toLowerCase() : '';
    if (!RASTER_IMAGE_EXTS.includes(ext)) return;
    let cancelled = false;
    void filesystemService.getThumbnail(entry.path).then((res) => {
      if (cancelled) return;
      if (res.ok && res.data) setThumb(res.data.dataUrl);
    });
    return () => {
      cancelled = true;
    };
  }, [entry.kind, entry.name, entry.path]);
  return thumb;
}

function fileTypeLabel(entry: FileEntry): string {
  if (entry.kind === 'directory') return 'Folder';
  const dot = entry.name.lastIndexOf('.');
  const ext = dot > 0 ? entry.name.slice(dot + 1).toLowerCase() : '';
  return ext ? `${ext.toUpperCase()} file` : 'File';
}

function formatDate(ms: number): string {
  const d = new Date(ms);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export interface FileCardProps {
  entry: FileEntry;
  selected: boolean;
  isCut: boolean;
  renaming: boolean;
  isDropTarget: boolean;
  isDraggingSource: boolean;
  onSelect: (e: React.MouseEvent) => void;
  onOpen: () => void;
  onOpenInNewTab: () => void;
  onContextMenu: (e: React.MouseEvent) => void;
  onDragStart: (paths: string[]) => void;
}

export function FileCard(p: FileCardProps): React.JSX.Element {
  const { entry, selected, isCut, renaming } = p;
  const inputRef = useRef<HTMLInputElement>(null);
  const tab = useExplorerStore((s) => s.tabs.find((t) => t.id === s.activeTabId));
  const isFavorite = useFavoritesStore((s) => s.favorites.includes(entry.path));
  const showExtensions = useViewStore((s) => s.showExtensions);

  useEffect(() => {
    if (renaming && inputRef.current) {
      inputRef.current.focus();
      const dot = entry.kind === 'file' ? entry.name.lastIndexOf('.') : -1;
      inputRef.current.setSelectionRange(0, dot > 0 ? dot : entry.name.length);
    }
  }, [renaming, entry]);

  const commit = () => {
    const value = inputRef.current?.value ?? entry.name;
    if (value === entry.name) {
      explorerController.cancelRename();
      return;
    }
    void explorerController.commitRename(entry.path, value);
  };

  const handleDragStart = (e: React.DragEvent) => {
    if (!tab) return;
    let paths = tab.selectedPaths;
    if (!paths.includes(entry.path)) {
      paths = [entry.path];
      explorerController.selectSingle(entry.path);
    }
    explorerController.beginInternalDrag(paths, e.dataTransfer);
    p.onDragStart(paths);
    e.stopPropagation();
  };

  const handleDragOver = (e: React.DragEvent) => {
    if (entry.kind !== 'directory') return;
    if (e.dataTransfer.types.includes('application/x-afm-paths')) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    if (entry.kind !== 'directory') return;
    e.preventDefault();
    e.stopPropagation();
    const paths = explorerController.decodeDragPayload(e.dataTransfer);
    if (!paths) return;
    void explorerController.dropMove(paths, entry.path);
  };

  const thumb = useThumbnail(entry);

  const className = [
    'file-card',
    selected ? 'selected' : '',
    isCut ? 'cut' : '',
    p.isDropTarget ? 'drop-target' : '',
    p.isDraggingSource ? 'drag-source' : '',
    entry.kind === 'directory' ? 'is-folder' : '',
    renaming ? 'renaming' : ''
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      className={className}
      draggable={!renaming}
      onDragStart={handleDragStart}
      onDragOver={entry.kind === 'directory' ? handleDragOver : undefined}
      onDrop={entry.kind === 'directory' ? handleDrop : undefined}
      onClick={p.onSelect}
      onDoubleClick={() => {
        // Files open with the OS default application; folders navigate inside AFM-X.
        p.onOpen();
      }}
      onContextMenu={p.onContextMenu}
      onKeyDown={(e) => {
        if (e.key === 'F2' && selected) {
          e.preventDefault();
          explorerController.beginRename(entry.path);
        }
      }}
      data-path={entry.path}
      tabIndex={-1}
      title={entry.path}
      role="button"
      aria-selected={selected}
    >
      <div className={`file-card-icon ${semClass(entry.kind === 'directory' ? 'folder' : 'file')}`}>
        {thumb ? (
          <img className="file-card-thumb" src={thumb} alt={entry.name} draggable={false} />
        ) : (
          <FileEntryIcon entry={entry} size={34} />
        )}
        {isFavorite && <span className="file-card-fav"><StarIcon filled size={11} /></span>}
        {entry.locked && <span className="vault-lock-badge" title="Locked in the Secure Vault">🔒</span>}
      </div>
      <div className="file-card-info">
        {renaming ? (
          <input
            ref={inputRef}
            className="rename-input"
            defaultValue={entry.name}
            onBlur={commit}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') commit();
              else if (e.key === 'Escape') explorerController.cancelRename();
            }}
          />
        ) : (
          <div className="file-card-name" title={entry.name}>{displayName(entry, showExtensions)}</div>
        )}
        <div className="file-card-type">{fileTypeLabel(entry)}</div>
        {entry.note && <div className="file-card-note" title={entry.note}>{entry.note}</div>}
      </div>
      <div className="file-card-meta">
        <span>{entry.kind === 'file' ? formatBytesShort(entry.size) : '—'}</span>
        <span>{formatDate(entry.modified)}</span>
      </div>
      {entry.kind === 'directory' && (
        <button
          className="mini-btn card-newtab"
          title="Open in new tab"
          onClick={(e) => {
            e.stopPropagation();
            p.onOpenInNewTab();
          }}
        >
          ⧉
        </button>
      )}
      <button
        className="mini-btn card-menu-btn"
        title="More actions"
        aria-label={`More actions for ${entry.name}`}
        onClick={(e) => {
          e.stopPropagation();
          // Opens the SAME shared ContextMenu at this card's position — no
          // second context-menu implementation.
          p.onContextMenu(e);
        }}
      >
        ⋯
      </button>
    </div>
  );
}
