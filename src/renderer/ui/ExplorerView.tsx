import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { explorerController } from '../controllers/explorerController';
import { useExplorerStore, type ExplorerTab } from '../store/explorerStore';
import { useViewStore, type SortKey, type SortDir } from '../store/viewStore';
import { buildContextMenu, type ContextMenuItem } from '../services/contextMenuService';
import { filesystemService } from '../services/filesystemService';
import { intelligenceController } from '../controllers/intelligenceController';
import type { FileEntry } from '../../shared/types';
import { FileCard } from './components/FileCard';
import { FileListItem } from './components/FileListItem';
import { ExplorerToolbar } from './components/ExplorerToolbar';
import { EmptyState } from './components/EmptyState';
import { SelectionSummary } from './components/SelectionSummary';
import { FolderIcon, FileGenericIcon, SearchIcon } from './components/icons';

function splitPath(dir: string): string[] {
  const trimmed = dir.replace(/[\\/]+$/, '');
  if (!trimmed) return [];
  return trimmed.split(/[\\/]+/).filter((s) => s.length > 0);
}

function typeLabel(entry: FileEntry): string {
  if (entry.kind === 'directory') return 'Folder';
  const dot = entry.name.lastIndexOf('.');
  return dot > 0 ? entry.name.slice(dot + 1).toUpperCase() : 'File';
}

function compareEntries(a: FileEntry, b: FileEntry, key: SortKey, dir: SortDir): number {
  if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1;
  let cmp = 0;
  switch (key) {
    case 'name':
      cmp = a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
      break;
    case 'kind':
      cmp = typeLabel(a).localeCompare(typeLabel(b), undefined, { sensitivity: 'base' });
      break;
    case 'size':
      cmp = a.size - b.size;
      break;
    case 'modified':
      cmp = a.modified - b.modified;
      break;
  }
  return dir === 'asc' ? cmp : -cmp;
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
  const viewMode = useViewStore((s) => s.viewMode);
  const sortKey = useViewStore((s) => s.sortKey);
  const sortDir = useViewStore((s) => s.sortDir);
  const filter = useViewStore((s) => s.filter);

  const [menu, setMenu] = useState<{ x: number; y: number; target: FileEntry | null } | null>(null);
  const [dropTargetPath, setDropTargetPath] = useState<string | null>(null);
  const [dragSourcePaths, setDragSourcePaths] = useState<string[] | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const anchorRef = useRef<string | null>(null);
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

  // Directory watcher + suggestion scan on directory change.
  useEffect(() => {
    if (!tab) return;
    const dir = tab.currentDir;
    void filesystemService.watchDirectory(dir);
    const off = filesystemService.onDirectoryChanged(({ path }) => {
      if (path === dir) {
        void explorerController.refresh();
      }
    });
    intelligenceController.scheduleScan(dir);
    return () => {
      off();
      void filesystemService.unwatchDirectory(dir);
    };
  }, [tab?.currentDir, tab?.id]);

  // Track drags and hand over to the OS on window exit.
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

  const visibleEntries = useMemo(() => {
    if (!tab) return [];
    const f = filter.trim().toLowerCase();
    let arr = f ? tab.entries.filter((e) => e.name.toLowerCase().includes(f)) : [...tab.entries];
    arr.sort((a, b) => compareEntries(a, b, sortKey, sortDir));
    return arr;
  }, [tab, filter, sortKey, sortDir]);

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

  const itemProps = (entry: FileEntry) => ({
    entry,
    selected: selectedPaths.includes(entry.path),
    isCut: cutSet.has(entry.path),
    renaming: renamingPath === entry.path,
    isDropTarget: dropTargetPath === entry.path && entry.kind === 'directory',
    isDraggingSource: dragSourcePaths?.includes(entry.path) ?? false,
    onSelect: handleRowClick(entry),
    onOpen: () => void explorerController.openDirectory(entry.path),
    onOpenInNewTab: () => void explorerController.openInNewTab(entry.path),
    onContextMenu: handleContextMenu(entry),
    onDragStart: (paths: string[]) => {
      dragPathsRef.current = paths;
      setDragSourcePaths(paths);
    }
  });

  const showEmpty = !tab.loading && !tab.error && entries.length === 0 && !filter;
  const showFilterEmpty = !tab.loading && !tab.error && entries.length > 0 && visibleEntries.length === 0;

  return (
    <div className="explorer-root">
      <TabBar />
      <ExplorerToolbar />
      <div
        ref={listRef}
        className={`entry-list ${viewMode === 'grid' ? 'grid-view' : 'list-view'}`}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onContextMenu={handleContextMenu(null)}
        onClick={(e) => {
          if (e.target === listRef.current) explorerController.clearSelection();
        }}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('application/x-afm-paths')) {
            e.preventDefault();
            const tgt = (e.target as HTMLElement).closest('[data-path]');
            setDropTargetPath(tgt ? tgt.getAttribute('data-path') : currentDir);
          }
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setDropTargetPath(null);
        }}
        onDrop={(e) => {
          e.preventDefault();
          const paths = explorerController.decodeDragPayload(e.dataTransfer);
          const tgt = (e.target as HTMLElement).closest('[data-path]');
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
        {tab.loading && (
          <EmptyState
            icon={<FolderIcon size={26} />}
            title="Loading…"
            hint={currentDir}
            tone="executing"
          />
        )}
        {showEmpty && (
          <EmptyState
            icon={<FolderIcon size={26} />}
            title="This folder is empty"
            hint="Drop files here, or use the toolbar to filter and navigate."
          />
        )}
        {showFilterEmpty && (
          <EmptyState
            icon={<SearchIcon size={24} />}
            title="No items match the filter"
            hint={`Nothing named "${filter}" in this folder.`}
            action={
              <button className="btn secondary" onClick={() => useViewStore.getState().setFilter('')}>
                Clear filter
              </button>
            }
          />
        )}
        {tab.error && !tab.loading && (
          <EmptyState
            icon={<FileGenericIcon size={24} />}
            title="Could not open this folder"
            hint={tab.error}
            tone="error"
          />
        )}
        {viewMode === 'grid' ? (
          <div className="file-grid">
            {visibleEntries.map((entry) => (
              <FileCard key={entry.path} {...itemProps(entry)} />
            ))}
          </div>
        ) : (
          visibleEntries.map((entry) => <FileListItem key={entry.path} {...itemProps(entry)} />)
        )}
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
      {!tab.loading && visibleEntries.length > 0 && (
        <div className="explorer-count muted small" aria-live="polite">
          {visibleEntries.length} of {entries.length} item{entries.length === 1 ? '' : 's'}
        </div>
      )}
      <SelectionSummary selectedPaths={selectedPaths} entries={entries} />
    </div>
  );
}

