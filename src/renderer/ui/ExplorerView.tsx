import { useCallback, useEffect, useRef, useState } from 'react';
import { explorerController } from '../controllers/explorerController';
import { useExplorerStore, type ExplorerTab } from '../store/explorerStore';
import { buildContextMenu, type ContextMenuItem } from '../services/contextMenuService';
import { filesystemService } from '../services/filesystemService';
import { favoritesController } from '../controllers/favoritesController';
import type { FileEntry } from '../../shared/types';

function formatSize(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(ms: number): string {
  return new Date(ms).toLocaleString();
}

function splitPath(dir: string): string[] {
  const trimmed = dir.replace(/[\\/]+$/, '');
  if (!trimmed) return [];
  return trimmed.split(/[\\/]+/).filter((s) => s.length > 0);
}

function joinPath(segments: string[], count: number, original: string): string {
  const slice = segments.slice(0, count);
  // Detect drive-letter root
  if (slice.length === 1 && /^[A-Za-z]:$/.test(slice[0])) return slice[0] + '\\';
  let out = slice.join('\\');
  // Preserve original separator style
  if (original.includes('/') && !original.includes('\\')) out = slice.join('/');
  return out;
}

function EntryRow({
  entry,
  selected,
  isCut,
  renaming,
  onSelect,
  onOpen,
  onOpenInNewTab,
  onContextMenu,
  isDropTarget,
  isDraggingSource,
  onDragStart
}: {
  entry: FileEntry;
  selected: boolean;
  isCut: boolean;
  renaming: boolean;
  onSelect: (e: React.MouseEvent) => void;
  onOpen: () => void;
  onOpenInNewTab: () => void;
  onContextMenu: (e: React.MouseEvent) => void;
  isDropTarget: boolean;
  isDraggingSource: boolean;
  onDragStart: (paths: string[]) => void;
}): React.JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null);
  const tab = useExplorerStore((s) => s.tabs.find((t) => t.id === s.activeTabId));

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

  const className = [
    'entry-row',
    selected ? 'selected' : '',
    isCut ? 'cut' : '',
    isDropTarget ? 'drop-target' : '',
    isDraggingSource ? 'drag-source' : ''
  ]
    .filter(Boolean)
    .join(' ');

  const handleDragStart = (e: React.DragEvent) => {
    if (!tab) return;
    let paths = tab.selectedPaths;
    if (!paths.includes(entry.path)) {
      paths = [entry.path];
      explorerController.selectSingle(entry.path);
    }
    explorerController.beginInternalDrag(paths, e.dataTransfer);
    onDragStart(paths);
    e.stopPropagation();
  };

  const handleDragOver = (e: React.DragEvent) => {
    if (entry.kind !== 'directory') return;
    if (e.dataTransfer.types.includes(explorerControllerMime)) {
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

  return (
    <div
      className={className}
      draggable={!renaming}
      onDragStart={handleDragStart}
      onDragOver={entry.kind === 'directory' ? handleDragOver : undefined}
      onDrop={entry.kind === 'directory' ? handleDrop : undefined}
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
      title={entry.path}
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
        <span className="entry-name">{entry.name}</span>
      )}
      <span className="entry-meta-right">
        {entry.kind === 'file' && <span className="entry-size">{formatSize(entry.size)}</span>}
        <span className="entry-date">{formatDate(entry.modified)}</span>
      </span>
      {entry.kind === 'directory' && (
        <button
          className="mini-btn"
          title="Open in new tab"
          onClick={(e) => {
            e.stopPropagation();
            onOpenInNewTab();
          }}
        >
          ⧉
        </button>
      )}
    </div>
  );
}

const explorerControllerMime = 'application/x-afm-paths';

function Breadcrumbs({ dir }: { dir: string }): React.JSX.Element {
  const segments = splitPath(dir);
  if (segments.length === 0) return <div className="breadcrumbs" />;
  return (
    <div className="breadcrumbs" role="navigation" aria-label="Breadcrumb">
      {segments.map((seg, i) => {
        const p = joinPath(segments, i + 1, dir);
        const isLast = i === segments.length - 1;
        return (
          <span key={p}>
            <button
              className={`breadcrumb-btn${isLast ? ' current' : ''}`}
              onClick={() => {
                if (!isLast) void explorerController.openDirectory(p);
              }}
              disabled={isLast}
            >
              {seg}
            </button>
            {!isLast && <span className="breadcrumb-sep">›</span>}
          </span>
        );
      })}
    </div>
  );
}

function TabBar(): React.JSX.Element {
  const tabs = useExplorerStore((s) => s.tabs);
  const activeTabId = useExplorerStore((s) => s.activeTabId);

  return (
    <div className="tabbar" role="tablist">
      {tabs.map((t) => (
        <Tab key={t.id} tab={t} active={t.id === activeTabId} />
      ))}
      <button
        className="tab tab-add"
        title="New tab (Ctrl+T)"
        onClick={() => explorerController.openNewTab()}
      >
        ＋
      </button>
    </div>
  );
}

function Tab({ tab, active }: { tab: ExplorerTab; active: boolean }): React.JSX.Element {
  const leaf = splitPath(tab.currentDir).slice(-1)[0] ?? tab.currentDir;
  return (
    <div
      className={`tab${active ? ' active' : ''}`}
      role="tab"
      aria-selected={active}
      onClick={() => explorerController.activateTab(tab.id)}
      onMouseDown={(e) => {
        // middle-click closes
        if (e.button === 1) {
          e.preventDefault();
          explorerController.closeTab(tab.id);
        }
      }}
      title={tab.currentDir}
    >
      <span className="tab-title">{leaf}</span>
      <button
        className="tab-close"
        title="Close tab (Ctrl+W)"
        onClick={(e) => {
          e.stopPropagation();
          explorerController.closeTab(tab.id);
        }}
      >
        ×
      </button>
    </div>
  );
}

export function ExplorerView(): React.JSX.Element {
  const tab = useExplorerStore((s) => s.tabs.find((t) => t.id === s.activeTabId));
  const clipboardOperation = useExplorerStore((s) => s.clipboardOperation);
  const clipboardPaths = useExplorerStore((s) => s.clipboardPaths);

  const [menu, setMenu] = useState<{ x: number; y: number; target: FileEntry | null } | null>(null);
  const [dropTargetPath, setDropTargetPath] = useState<string | null>(null);
  const [dragSourcePaths, setDragSourcePaths] = useState<string[] | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const anchorRef = useRef<string | null>(null);
  // Paths of the drag currently in flight + flag so the OS drag handoff happens
  // exactly once per drag.
  const dragPathsRef = useRef<string[]>([]);
  const osDragEscalatedRef = useRef(false);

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

  // Directory watcher: refresh active tab when its directory changes externally.
  useEffect(() => {
    if (!tab) return;
    const dir = tab.currentDir;
    void filesystemService.watchDirectory(dir);
    const off = filesystemService.onDirectoryChanged(({ path }) => {
      if (path === dir) {
        void explorerController.refresh();
      }
    });
    return () => {
      off();
      void filesystemService.unwatchDirectory(dir);
    };
  }, [tab?.currentDir, tab?.id]);

  // Track drags through the list so rows can highlight themselves, and hand
  // the drag over to the OS when the pointer leaves the window. The internal
  // HTML5 drag (custom payload) keeps working while the pointer is inside;
  // once it exits, Electron's startDrag takes over with the real file paths.
  useEffect(() => {
    const onDragEnd = () => {
      setDragSourcePaths(null);
      setDropTargetPath(null);
      dragPathsRef.current = [];
      osDragEscalatedRef.current = false;
    };
    const onWindowDragLeave = (e: DragEvent) => {
      if (osDragEscalatedRef.current) return;
      if (dragPathsRef.current.length === 0) return;
      // Leaving the window: no related target and the pointer is at/outside
      // the window edge.
      const outside =
        e.relatedTarget === null &&
        (e.clientX <= 0 || e.clientY <= 0 || e.clientX >= window.innerWidth || e.clientY >= window.innerHeight);
      if (outside) {
        osDragEscalatedRef.current = true;
        explorerController.beginOsDrag(dragPathsRef.current);
      }
    };
    window.addEventListener('dragend', onDragEnd);
    window.addEventListener('drop', onDragEnd);
    window.addEventListener('dragleave', onWindowDragLeave);
    return () => {
      window.removeEventListener('dragend', onDragEnd);
      window.removeEventListener('drop', onDragEnd);
      window.removeEventListener('dragleave', onWindowDragLeave);
    };
  }, []);

  if (!tab) {
    return <div className="entry-list empty">No tab open.</div>;
  }

  const entries = tab.entries;
  const selectedPaths = tab.selectedPaths;
  const renamingPath = tab.renamingPath;
  const currentDir = tab.currentDir;

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (renamingPath !== null) return;
    const target = e.target as HTMLElement;
    if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') return;

    if (e.ctrlKey || e.metaKey) {
      const key = e.key.toLowerCase();
      switch (key) {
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
          useExplorerStore.getState().setActiveSelection(entries.map((en) => en.path));
          return;
        case 't':
          e.preventDefault();
          explorerController.openNewTab();
          return;
        case 'w':
          e.preventDefault();
          if (tab) explorerController.closeTab(tab.id);
          return;
        case 'd':
          e.preventDefault();
          explorerController.duplicateActiveTab();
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
      case 'F5':
        void explorerController.refresh();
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
      case 'openInNewTab':
        if (menu?.target?.kind === 'directory') void explorerController.openInNewTab(menu.target.path);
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
        void explorerController.paste(menu?.target?.kind === 'directory' ? menu.target.path : undefined);
        break;
      case 'duplicate':
        void explorerController.duplicateSelection();
        break;
      case 'delete':
        void explorerController.deleteSelection();
        break;
    }
  };

  const canGoBack = tab.back.length > 0;
  const canGoForward = tab.forward.length > 0;

  return (
    <div className="explorer-root">
      <TabBar />
      <div className="nav-bar">
        <button
          className="nav-btn"
          disabled={!canGoBack}
          onClick={() => void explorerController.goBack()}
          title="Back"
        >
          ←
        </button>
        <button
          className="nav-btn"
          disabled={!canGoForward}
          onClick={() => void explorerController.goForward()}
          title="Forward"
        >
          →
        </button>
        <button
          className="nav-btn"
          onClick={() => void explorerController.goUp()}
          title="Up"
        >
          ↑
        </button>
        <button
          className="nav-btn"
          onClick={() => void explorerController.refresh()}
          disabled={tab.loading}
          title="Refresh (F5)"
        >
          ↻
        </button>
        <Breadcrumbs dir={currentDir} />
        <button
          className="nav-btn fav"
          title="Add current folder to favorites"
          onClick={() => void favoritesController.addCurrentDir()}
        >
          ☆
        </button>
      </div>

      <div
        ref={listRef}
        className="entry-list"
        tabIndex={0}
        onKeyDown={onKeyDown}
        onContextMenu={handleContextMenu(null)}
        onClick={(e) => {
          if (e.target === listRef.current) explorerController.clearSelection();
        }}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes(explorerControllerMime)) {
            e.preventDefault();
            const tgt = (e.target as HTMLElement).closest('.entry-row');
            setDropTargetPath(tgt ? tgt.getAttribute('data-path') : currentDir);
          }
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setDropTargetPath(null);
        }}
        onDrop={(e) => {
          e.preventDefault();
          const paths = explorerController.decodeDragPayload(e.dataTransfer);
          const tgt = (e.target as HTMLElement).closest('.entry-row');
          const rowDir = tgt?.getAttribute('data-path');
          if (paths) {
            if (rowDir) {
              const entry = entries.find((en) => en.path === rowDir);
              if (entry && entry.kind === 'directory') {
                void explorerController.dropMove(paths, entry.path);
                setDragSourcePaths(null);
                setDropTargetPath(null);
                return;
              }
            }
            void explorerController.dropMove(paths, currentDir);
          }
          setDragSourcePaths(null);
          setDropTargetPath(null);
        }}
      >
        {tab.loading && <div className="empty-hint">Loading…</div>}
        {!tab.loading && entries.length === 0 && !tab.error && (
          <div className="empty-hint">This folder is empty.</div>
        )}
        {tab.error && !tab.loading && <div className="empty-hint error">{tab.error}</div>}
        {entries.map((entry) => (
          <EntryRow
            key={entry.path}
            entry={entry}
            selected={selectedPaths.includes(entry.path)}
            isCut={cutSet.has(entry.path)}
            renaming={renamingPath === entry.path}
            onSelect={handleRowClick(entry)}
            onOpen={() => void explorerController.openDirectory(entry.path)}
            onOpenInNewTab={() => void explorerController.openInNewTab(entry.path)}
            onContextMenu={handleContextMenu(entry)}
            isDropTarget={dropTargetPath === entry.path && entry.kind === 'directory'}
            isDraggingSource={dragSourcePaths?.includes(entry.path) ?? false}
            onDragStart={(paths) => {
              dragPathsRef.current = paths;
              setDragSourcePaths(paths);
            }}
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
    </div>
  );
}
