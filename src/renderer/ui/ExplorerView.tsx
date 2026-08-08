import { useCallback, useEffect, useRef, useState } from 'react';
import { explorerController } from '../controllers/explorerController';
import { useExplorerStore } from '../store/explorerStore';
import { buildContextMenu, type ContextMenuItem } from '../services/contextMenuService';
import type { FileEntry } from '../../shared/types';

function formatSize(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function EntryRow({
  entry,
  selected,
  isCut,
  renaming,
  onSelect,
  onOpen,
  onContextMenu
}: {
  entry: FileEntry;
  selected: boolean;
  isCut: boolean;
  renaming: boolean;
  onSelect: (e: React.MouseEvent) => void;
  onOpen: () => void;
  onContextMenu: (e: React.MouseEvent) => void;
}): React.JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null);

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

  const className = `entry-row${selected ? ' selected' : ''}${isCut ? ' cut' : ''}`;

  return (
    <div
      className={className}
      onClick={onSelect}
      onDoubleClick={() => {
        if (entry.kind === 'directory') onOpen();
      }}
      onContextMenu={onContextMenu}
      onKeyDown={(e) => {
        if (e.key === 'F2' && selected) {
          e.preventDefault();
          explorerController.beginRename(entry.path);
        }
      }}
      data-path={entry.path}
      tabIndex={-1}
    >
      <span className="entry-icon">{entry.kind === 'directory' ? '📁' : '📄'}</span>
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
        <span>{entry.name}</span>
      )}
      {entry.kind === 'file' && <span className="entry-meta">{formatSize(entry.size)}</span>}
    </div>
  );
}

export function ExplorerView(): React.JSX.Element {
  const entries = useExplorerStore((s) => s.entries);
  const selectedPaths = useExplorerStore((s) => s.selectedPaths);
  const clipboardOperation = useExplorerStore((s) => s.clipboardOperation);
  const clipboardPaths = useExplorerStore((s) => s.clipboardPaths);
  const renamingPath = useExplorerStore((s) => s.renamingPath);
  const currentDir = useExplorerStore((s) => s.currentDir);

  const [menu, setMenu] = useState<{ x: number; y: number; target: FileEntry | null } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const anchorRef = useRef<string | null>(null);

  const cutSet = new Set(clipboardOperation === 'cut' ? clipboardPaths : []);

  const closeMenu = useCallback(() => setMenu(null), []);

  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('.context-menu')) closeMenu();
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('blur', closeMenu);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('blur', closeMenu);
    };
  }, [menu, closeMenu]);

  const renaming = renamingPath !== null;

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (renaming) return;
    const target = e.target as HTMLElement;
    if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') return;

    if (e.ctrlKey || e.metaKey) {
      switch (e.key.toLowerCase()) {
        case 'c':
          explorerController.copySelection();
          break;
        case 'x':
          explorerController.cutSelection();
          break;
        case 'v':
          void explorerController.paste();
          break;
        case 'a':
          e.preventDefault();
          useExplorerStore.getState().setSelection(entries.map((en) => en.path));
          return;
        default:
          return;
      }
      e.preventDefault();
      return;
    }
    switch (e.key) {
      case 'F2': {
        const first = selectedPaths[0];
        if (first) {
          e.preventDefault();
          explorerController.beginRename(first);
        }
        break;
      }
      case 'Delete':
        void explorerController.deleteSelection();
        break;
      case 'Backspace':
        void explorerController.goUp();
        break;
      default:
        break;
    }
  };

  const handleRowClick = (entry: FileEntry) => (e: React.MouseEvent) => {
    if (e.shiftKey && anchorRef.current) {
      explorerController.rangeSelection(anchorRef.current, entry.path);
    } else if (e.ctrlKey || e.metaKey) {
      explorerController.toggleSelection(entry.path);
      anchorRef.current = entry.path;
    } else {
      explorerController.selectSingle(entry.path);
      anchorRef.current = entry.path;
    }
  };

  const handleContextMenu = (entry: FileEntry | null) => (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (entry && !selectedPaths.includes(entry.path)) {
      explorerController.selectSingle(entry.path);
      anchorRef.current = entry.path;
    }
    setMenu({ x: e.clientX, y: e.clientY, target: entry });
  };

  const menuItems: ContextMenuItem[] = menu
    ? buildContextMenu({
        hasSelection: selectedPaths.length > 0,
        hasClipboard: clipboardPaths.length > 0,
        targetIsDirectory: menu.target?.kind === 'directory'
      })
    : [];

  const runMenuAction = (id: ContextMenuItem['id']) => {
    closeMenu();
    switch (id) {
      case 'open':
        if (menu?.target?.kind === 'directory') void explorerController.openDirectory(menu.target.path);
        break;
      case 'rename': {
        const first = selectedPaths[0];
        if (first) explorerController.beginRename(first);
        break;
      }
      case 'copy':
        explorerController.copySelection();
        break;
      case 'cut':
        explorerController.cutSelection();
        break;
      case 'paste':
        void explorerController.paste(
          menu?.target?.kind === 'directory' ? menu.target.path : undefined
        );
        break;
      case 'duplicate':
        void explorerController.duplicateSelection();
        break;
      case 'delete':
        void explorerController.deleteSelection();
        break;
    }
  };

  return (
    <div
      ref={listRef}
      className="entry-list"
      tabIndex={0}
      onKeyDown={onKeyDown}
      onContextMenu={handleContextMenu(null)}
      onClick={(e) => {
        if (e.target === listRef.current) explorerController.clearSelection();
      }}
    >
      {!currentDir && <div className="empty-hint">Loading…</div>}
      {currentDir && entries.length === 0 && <div className="empty-hint">This folder is empty.</div>}
      {entries.map((entry) => (
        <EntryRow
          key={entry.path}
          entry={entry}
          selected={selectedPaths.includes(entry.path)}
          isCut={cutSet.has(entry.path)}
          renaming={renamingPath === entry.path}
          onSelect={handleRowClick(entry)}
          onOpen={() => void explorerController.openDirectory(entry.path)}
          onContextMenu={handleContextMenu(entry)}
        />
      ))}
      {menu && (
        <div className="context-menu" style={{ left: menu.x, top: menu.y }}>
          {menuItems.map((item) => (
            <div key={item.id}>
              {item.separatorBefore && <div className="context-menu-separator" />}
              <div
                className={`context-menu-item${item.enabled ? '' : ' disabled'}${item.danger ? ' danger' : ''}`}
                onClick={() => {
                  if (item.enabled) runMenuAction(item.id);
                }}
              >
                <span>{item.label}</span>
                {item.shortcut && <span className="context-menu-shortcut">{item.shortcut}</span>}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
