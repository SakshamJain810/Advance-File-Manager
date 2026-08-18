import { useEffect, useRef } from 'react';
import type { FileEntry } from '../../../shared/types';
import { explorerController } from '../../controllers/explorerController';
import { useExplorerStore } from '../../store/explorerStore';
import { useViewStore, type DetailsColumnKey } from '../../store/viewStore';
import { useFavoritesStore } from '../../store/favoritesStore';
import { displayName } from '../entryDisplay';
import { FileEntryIcon, StarIcon } from './icons';
import { semClass } from './tokens';
import { formatBytesShort } from './StorageBar';

function fileTypeLabel(entry: FileEntry): string {
  if (entry.kind === 'directory') return 'Folder';
  const dot = entry.name.lastIndexOf('.');
  const ext = dot > 0 ? entry.name.slice(dot + 1).toLowerCase() : '';
  return ext ? ext.toUpperCase() : 'File';
}

function fileExtensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return '—';
  return name.slice(dot + 1).toLowerCase();
}

function formatDate(ms: number): string {
  return new Date(ms).toLocaleString();
}

export interface FileListItemProps {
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

export function FileListItem(p: FileListItemProps): React.JSX.Element {
  const { entry, selected, isCut, renaming } = p;
  const inputRef = useRef<HTMLInputElement>(null);
  const tab = useExplorerStore((s) => s.tabs.find((t) => t.id === s.activeTabId));
  const isFavorite = useFavoritesStore((s) => s.favorites.includes(entry.path));
  const viewMode = useViewStore((s) => s.viewMode);
  const showExtensions = useViewStore((s) => s.showExtensions);
  const detailsColumns = useViewStore((s) => s.detailsColumns);
  const details = viewMode === 'details';
  const col = (key: DetailsColumnKey): boolean => details && detailsColumns[key];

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

  const className = [
    'entry-row',
    selected ? 'selected' : '',
    isCut ? 'cut' : '',
    p.isDropTarget ? 'drop-target' : '',
    p.isDraggingSource ? 'drag-source' : ''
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
    >
      <span className={`entry-icon ${semClass(entry.kind === 'directory' ? 'folder' : 'file')}`}>
        <FileEntryIcon entry={entry} size={17} />
        {entry.locked && <span className="vault-lock-badge" title="Locked in the Secure Vault">🔒</span>}
      </span>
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
        <span className="entry-name">
          {displayName(entry, showExtensions)}
          {isFavorite && <StarIcon filled size={11} className="entry-fav-star" />}
        </span>
      )}
      {entry.note && <span className="entry-note" title={entry.note}>{entry.note}</span>}
      <span className="entry-type">{fileTypeLabel(entry)}</span>
      <span className="entry-size">{entry.kind === 'file' ? formatBytesShort(entry.size) : '—'}</span>
      <span className="entry-date">{formatDate(entry.modified)}</span>
      {col('created') && <span className="entry-date">{entry.created && entry.created > 0 ? formatDate(entry.created) : '—'}</span>}
      {col('accessed') && <span className="entry-date">{entry.accessed && entry.accessed > 0 ? formatDate(entry.accessed) : '—'}</span>}
      {col('extension') && (
        <span className="entry-ext">{entry.kind === 'directory' ? '—' : fileExtensionOf(entry.name)}</span>
      )}
      {col('path') && <span className="entry-path" title={entry.path}>{entry.path}</span>}
      {entry.kind === 'directory' && (
        <button
          className="mini-btn"
          title="Open in new tab"
          onClick={(e) => {
            e.stopPropagation();
            p.onOpenInNewTab();
          }}
        >
          ⧉
        </button>
      )}
    </div>
  );
}
