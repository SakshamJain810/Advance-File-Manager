import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { explorerController } from '../controllers/explorerController';
import { propertiesController } from '../controllers/propertiesController';
import { useExplorerStore, type ExplorerTab } from '../store/explorerStore';
import { useViewStore, type SortKey, type SortDir } from '../store/viewStore';
import { buildContextMenu, type ContextMenuItem } from '../services/contextMenuService';
import { filesystemService } from '../services/filesystemService';
import { intelligenceController } from '../controllers/intelligenceController';
import { shareSendToController } from '../controllers/shareSendToController';
import { useVaultStore } from '../store/vaultStore';
import { useVaultUiStore } from '../store/vaultUiStore';
import type { FileEntry } from '../../shared/types';
import { FileCard } from './components/FileCard';
import { FileListItem } from './components/FileListItem';
import { ContextMenu } from './components/ContextMenu';
import { ExplorerToolbar } from './components/ExplorerToolbar';
import { EmptyState } from './components/EmptyState';
import { SelectionSummary } from './components/SelectionSummary';
import { groupEntries } from './entryDisplay';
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
    case 'created':
      cmp = (a.created ?? 0) - (b.created ?? 0);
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
  const groupBy = useViewStore((s) => s.groupBy);
  const [dropTargetPath, setDropTargetPath] = useState<string | null>(null);
  const [dragSourcePaths, setDragSourcePaths] = useState<string[] | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const anchorRef = useRef<string | null>(null);
  const dragPathsRef = useRef<string[]>([]);
  const osDragEscalatedRef = useRef(false);

  const cutSet = new Set(clipboardOperation === 'cut' ? clipboardPaths : []);

  const closeMenu = useCallback(() => setMenu(null), []);

  // Directory watcher + suggestion scan on directory change.
  const dir = tab?.currentDir;
  const tabId = tab?.id;
  useEffect(() => {
    if (!dir) return;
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
  }, [dir, tabId]);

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
          if (e.shiftKey) {
            // Reopen the most recently closed tab (Windows Ctrl+Shift+T parity).
            const id = useExplorerStore.getState().reopenClosedTab();
            if (id) {
              const t = useExplorerStore.getState().tabs.find((x) => x.id === id);
              if (t) void explorerController.openDirectory(t.currentDir);
            }
          } else {
            explorerController.openNewTab();
          }
          return;
        case 'w':
          e.preventDefault();
          if (tab) explorerController.closeTab(tab.id);
          return;
        case 'd':
          e.preventDefault();
          explorerController.duplicateActiveTab();
          return;
        case 'n':
          if (e.shiftKey) {
            e.preventDefault();
            void explorerController.newFolder();
            return;
          }
          e.preventDefault();
          explorerController.openNewFile();
          return;
        default:
          return;
      }
      e.preventDefault();
      return;
    }
    if (e.altKey) {
      switch (e.key) {
        case 'ArrowLeft':
          e.preventDefault();
          void explorerController.goBack();
          return;
        case 'ArrowRight':
          e.preventDefault();
          void explorerController.goForward();
          return;
        case 'ArrowUp':
          e.preventDefault();
          void explorerController.goUp();
          return;
        default:
          return;
      }
    }
    switch (e.key) {
      case 'Enter': {
        const first = entries.find((en) => en.path === selectedPaths[0]);
        if (first) {
          e.preventDefault();
          void explorerController.openEntry(first);
        }
        break;
      }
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

  const selectedEntries = entries.filter((e) => selectedPaths.includes(e.path));
  const menuItems: ContextMenuItem[] = menu
    ? buildContextMenu({
        hasSelection: selectedPaths.length > 0,
        hasClipboard: clipboardPaths.length > 0,
        targetIsDirectory: menu.target?.kind === 'directory',
        singleTarget: selectedPaths.length === 1 && menu.target !== null,
        targetIsZip: menu.target?.kind === 'file' && /\.[zZ][iI][pP]$/.test(menu.target.name),
        hasLocked: selectedEntries.some((e) => e.locked === true),
        hasUnlocked: selectedEntries.some((e) => e.locked !== true)
      })
    : [];

  const runMenuAction = (id: ContextMenuItem['id']) => {
    closeMenu();
    const target = menu?.target;
    switch (id) {
      case 'open':
        if (target) void explorerController.openEntry(target);
        break;
      case 'openInNewTab':
        if (target?.kind === 'directory') void explorerController.openInNewTab(target.path);
        break;
      case 'openWith':
        if (target) void explorerController.openWith(target.path);
        break;
      case 'openLocation':
        if (target) void explorerController.openLocation(target.path);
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
        void explorerController.paste(target?.kind === 'directory' ? target.path : undefined);
        break;
      case 'duplicate':
        void explorerController.duplicateSelection();
        break;
      case 'copyPath':
        if (target) void propertiesController.copyText(target.path);
        break;
      case 'copyRelativePath':
        void explorerController.copyRelativePaths();
        break;
      case 'hash':
        if (target && target.kind === 'file') propertiesController.openWithHash(target.path);
        break;
      case 'compress':
        void explorerController.compressSelection();
        break;
      case 'extractHere':
        if (target) void explorerController.extractZipEntry(target.path);
        break;
      case 'extractToFolder':
        if (target) void explorerController.extractZipToFolder(target.path);
        break;
      case 'createShortcut':
        void explorerController.createShortcutForSelection();
        break;
      case 'shareSendTo': {
        // Unified Share / Send To — real destinations, single or multi selection.
        const paths = selectedPaths.length > 0 ? selectedPaths : target ? [target.path] : [];
        const kinds = paths
          .map((p) => entries.find((e) => e.path === p)?.kind)
          .filter((k): k is FileEntry['kind'] => k !== undefined);
        if (paths.length > 0) void shareSendToController.open(paths, kinds);
        break;
      }
      case 'lock': {
        const paths = selectedPaths.length > 0
          ? selectedPaths.filter((p) => entries.find((e) => e.path === p && e.locked !== true))
          : target && !target.locked
            ? [target.path]
            : [];
        if (paths.length > 0) useVaultUiStore.getState().openLock(paths);
        break;
      }
      case 'unlock': {
        // Resolve real vault ids from the renderer vault store (id = vault UUID,
        // not the path) for the locked selection.
        const vaultItems = useVaultStore.getState().items;
        const locked = selectedEntries.filter((e) => e.locked === true);
        const ids = locked
          .map((e) => vaultItems.find((v) => v.originalPath === e.path)?.id)
          .filter((id): id is string => !!id);
        const label = locked.length === 1 ? locked[0].name : `${locked.length} locked item(s)`;
        if (ids.length > 0) useVaultUiStore.getState().openUnlock(ids, label);
        else if (target?.locked) useVaultUiStore.getState().openUnlock([], target.name);
        break;
      }
      case 'properties':
        if (target) propertiesController.open(target.path);
        break;
      case 'delete':
        void explorerController.deleteSelection();
        break;
      case 'deletePermanently':
        void explorerController.deletePermanently();
        break;
      case 'newFolder':
        void explorerController.newFolder();
        break;
      case 'newFile':
        explorerController.openNewFile();
        break;
      case 'refresh':
        void explorerController.refresh();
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
    onOpen: () => void explorerController.openEntry(entry),
    onOpenInNewTab: () => void explorerController.openInNewTab(entry.path),
    onContextMenu: handleContextMenu(entry),
    onDragStart: (paths: string[]) => {
      dragPathsRef.current = paths;
      setDragSourcePaths(paths);
    }
  });

  const showEmpty = !tab.loading && !tab.error && entries.length === 0 && !filter;
  const showFilterEmpty = !tab.loading && !tab.error && entries.length > 0 && visibleEntries.length === 0;
  const groups = groupEntries(visibleEntries, groupBy);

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
          <div className="file-sections">
            {visibleEntries.some((e) => e.kind === 'directory') && (
              <section className="file-section" aria-label="Folders">
                <div className="file-section-head">Folders</div>
                <div className="file-grid">
                  {visibleEntries
                    .filter((e) => e.kind === 'directory')
                    .map((entry) => (
                      <FileCard key={entry.path} {...itemProps(entry)} />
                    ))}
                </div>
              </section>
            )}
            {visibleEntries.some((e) => e.kind !== 'directory') && (
              <section className="file-section" aria-label="Files">
                <div className="file-section-head">Files</div>
                <div className="file-grid file-grid-files">
                  {visibleEntries
                    .filter((e) => e.kind !== 'directory')
                    .map((entry) => (
                      <FileCard key={entry.path} {...itemProps(entry)} />
                    ))}
                </div>
              </section>
            )}
          </div>
        ) : (
          groups.map((g) => (
            <div key={g.header || '__ungrouped'} className="entry-group">
              {g.header && <div className="entry-group-head">{g.header}</div>}
              {g.entries.map((entry) => (
                <FileListItem key={entry.path} {...itemProps(entry)} />
              ))}
            </div>
          ))
        )}
        {menu && (
          <ContextMenu x={menu.x} y={menu.y} items={menuItems} onAction={runMenuAction} onClose={closeMenu} />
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

