import { useMemo, useState } from 'react';
import { useSearchResultsStore } from '../../store/searchResultsStore';
import { useViewStore, type SortKey, type SortDir } from '../../store/viewStore';
import { useToastStore } from '../../store/toastStore';
import { searchResultsController } from '../../controllers/searchResultsController';
import { explorerController } from '../../controllers/explorerController';
import { propertiesController } from '../../controllers/propertiesController';
import { shareSendToController } from '../../controllers/shareSendToController';
import { useFavoritesStore } from '../../store/favoritesStore';
import { favoritesController } from '../../controllers/favoritesController';
import { buildContextMenu, type ContextMenuItem } from '../../services/contextMenuService';
import type { FileEntry } from '../../../shared/types';
import { FileCard } from './FileCard';
import { FileListItem } from './FileListItem';
import { ContextMenu } from './ContextMenu';
import { EmptyState } from './EmptyState';
import { SelectionSummary } from './SelectionSummary';
import { semClass } from './tokens';
import { formatBytesShort } from './StorageBar';
import {
  AgentIcon,
  BackIcon,
  CloseIcon,
  FilterIcon,
  RefreshIcon,
  SearchIcon,
  SortIcon,
  StarIcon,
  ChevronDownIcon
} from './icons';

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


export function AgentResultsView(): React.JSX.Element {
  const collection = useSearchResultsStore((s) => s.collection);
  const selectedPaths = useSearchResultsStore((s) => s.selectedPaths);
  const renamingPath = useSearchResultsStore((s) => s.renamingPath);
  const viewMode = useViewStore((s) => s.viewMode);
  const sortKey = useViewStore((s) => s.sortKey);
  const sortDir = useViewStore((s) => s.sortDir);
  const filter = useViewStore((s) => s.filter);
  const pushToast = useToastStore((s) => s.push);
  const [menu, setMenu] = useState<{ x: number; y: number; target: FileEntry | null } | null>(null);

  const favorites = useFavoritesStore((s) => s.favorites);

  const visibleEntries = useMemo(() => {
    if (!collection) return [];
    const f = filter.trim().toLowerCase();
    let arr = f ? collection.entries.filter((e) => e.name.toLowerCase().includes(f)) : [...collection.entries];
    arr.sort((a, b) => compareEntries(a, b, sortKey, sortDir));
    return arr;
  }, [collection, filter, sortKey, sortDir]);

  if (!collection) return <EmptyState title="No agent results" hint="Ask the agent to search or analyze files." />;

  const entries = collection.entries;

  const handleClick = (entry: FileEntry) => (e: React.MouseEvent) => {
    if (e.shiftKey) {
      searchResultsController.rangeSelection(entries[0]?.path ?? entry.path, entry.path);
    } else if (e.ctrlKey || e.metaKey) {
      searchResultsController.toggleSelection(entry.path);
    } else {
      searchResultsController.selectSingle(entry.path);
    }
  };

  const handleContextMenu = (entry: FileEntry | null) => (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (entry && !selectedPaths.includes(entry.path)) {
      searchResultsController.selectSingle(entry.path);
    }
    setMenu({ x: e.clientX, y: e.clientY, target: entry });
  };

  const menuItems: ContextMenuItem[] = menu
    ? (() => {
        const base = buildContextMenu({
          hasSelection: selectedPaths.length > 0,
          hasClipboard: useSearchResultsStore.getState().collection !== null,
          targetIsDirectory: menu.target?.kind === 'directory',
          singleTarget: menu.target !== null && selectedPaths.length === 1,
          targetIsZip: menu.target ? /\.zip$/i.test(menu.target.name) : false,
          hasLocked: entries.some((e) => selectedPaths.includes(e.path) && e.locked === true),
          hasUnlocked: entries.some((e) => selectedPaths.includes(e.path) && e.locked !== true)
        });
        // OPEN LOCATION — navigate the Explorer to the original parent folder.
        // Inserted after "Open in New Tab" and only when a single item is targeted.
        const idx = base.findIndex((i) => i.id === 'openInNewTab');
        const openLocation: ContextMenuItem = {
          id: 'openLocation',
          label: 'Open Location',
          enabled: menu.target !== null,
          separatorBefore: true
        };
        const next = [...base];
        next.splice(idx >= 0 ? idx + 1 : 2, 0, openLocation);
        return next;
      })()
    : [];

  const runMenuAction = (id: ContextMenuItem['id']) => {
    setMenu(null);
    if (!menu?.target) return;
    const target = menu.target;
    switch (id) {
      case 'open':
        // Same unified Open service as the Explorer: folders navigate inside
        // AFM-X, files open with the OS default application.
        void searchResultsController.openEntry(target);
        break;
      case 'openInNewTab':
        if (target.kind === 'directory') {
          void explorerController.openInNewTab(target.path);
        }
        break;
      case 'openWith':
        void explorerController.openWith(target.path);
        break;
      case 'openLocation':
        void searchResultsController.openLocation(target);
        break;
      case 'rename':
        searchResultsController.beginRename(target.path);
        break;
      case 'copy':
        searchResultsController.copySelection();
        break;
      case 'cut':
        searchResultsController.cutSelection();
        break;
      case 'paste':
        pushToast('info', 'Paste', 'Paste works in a folder — navigate there and press Ctrl+V.');
        break;
      case 'duplicate':
        void searchResultsController.duplicateSelection();
        break;
      case 'copyPath':
        void propertiesController.copyText(target.path);
        break;
      case 'compress':
        void explorerController.compressSelection(selectedPaths.length > 0 ? selectedPaths : [target.path]);
        break;
      case 'extractHere': {
        // Extract into the archive's own parent folder (predictable from results).
        const parent = target.path.replace(/[\\/][^\\/]*$/, '');
        if (parent && parent !== target.path) void explorerController.extractZipEntry(target.path, parent);
        break;
      }
      case 'extractToFolder': {
        const parent = target.path.replace(/[\\/][^\\/]*$/, '');
        if (parent && parent !== target.path) void explorerController.extractZipToFolder(target.path, parent);
        break;
      }
      case 'createShortcut':
        void explorerController.createShortcutForSelection(undefined, target.path);
        break;
      case 'shareSendTo': {
        // Agent results are real path references — the unified feature works on
        // them (single or multi selection).
        const paths = selectedPaths.length > 0 ? selectedPaths : [target.path];
        const kinds = paths
          .map((p) => entries.find((e) => e.path === p)?.kind)
          .filter((k): k is FileEntry['kind'] => k !== undefined);
        void shareSendToController.open(paths, kinds);
        break;
      }
      case 'properties':
        propertiesController.open(target.path);
        break;
      case 'delete':
        void searchResultsController.deleteSelection();
        break;
      case 'deletePermanently':
        void searchResultsController.deletePermanentlySelection();
        break;
      case 'newFolder':
        void explorerController.newFolder();
        break;
      case 'refresh':
        void searchResultsController.refresh();
        break;
    }
  };

  const itemProps = (entry: FileEntry) => ({
    entry,
    selected: selectedPaths.includes(entry.path),
    isCut: false,
    renaming: renamingPath === entry.path,
    isDropTarget: false,
    isDraggingSource: false,
    onSelect: handleClick(entry),
    onOpen: () => void searchResultsController.openEntry(entry),
    onOpenInNewTab: () => {
      if (entry.kind === 'directory') {
        void explorerController.openInNewTab(entry.path);
      }
    },
    onContextMenu: handleContextMenu(entry),
    onDragStart: () => undefined
  });

  const isDuplicates = collection.resultType === 'duplicates';
  const isAnalytical = collection.resultType === 'analytical';

  const showEmpty = entries.length === 0;
  const showFilterEmpty = entries.length > 0 && visibleEntries.length === 0;

  const allSelected = entries.length > 0 && selectedPaths.length === entries.length;

  return (
    <div className="explorer-root results-workspace">
      {/* Results header */}
      <div className="results-header">
        <div className="results-title-row">
          <span className={`results-badge ${semClass('ai')}`}>
            <AgentIcon size={13} />
            AGENT SEARCH RESULTS
          </span>
          <span className="results-title">{collection.title}</span>
        </div>
        <div className="results-subtitle">
          <span className="results-query">“{collection.query}”</span>
        </div>
        <div className="results-meta">
          {collection.totalMatches !== undefined && collection.totalMatches > entries.length ? (
            <span>
              {entries.length} of {collection.totalMatches.toLocaleString()} item{collection.totalMatches === 1 ? '' : 's'} shown
            </span>
          ) : (
            <span>{entries.length} item{entries.length === 1 ? '' : 's'}</span>
          )}
          {collection.totalSize > 0 && <span>· {formatBytesShort(collection.totalSize)}</span>}
          {collection.scope && (
            <span className="results-scope" title={collection.scope}>
              · Scope: {collection.scopeType === 'this_pc' ? 'THIS PC' : collection.scope}
            </span>
          )}
          {collection.scopeType === 'this_pc' &&
            collection.searchedDrives !== undefined &&
            collection.searchedDrives.length > 0 && (
              <span className="results-scope">
                · Drives searched: {collection.searchedDrives.length} ({collection.searchedDrives.join(', ')})
              </span>
            )}
          {collection.durationMs > 0 && <span>· {collection.durationMs} ms</span>}
        </div>
        {collection.scopeType === 'this_pc' && collection.skippedDrives && collection.skippedDrives.length > 0 && (
          <div className="results-subnote">
            Skipped {collection.skippedDrives.length} inaccessible drive{collection.skippedDrives.length === 1 ? '' : 's'} (
            {collection.skippedDrives.join(', ')}) — these were NOT searched.
          </div>
        )}
        {/* Honest partial-scan reporting: never claim a full search that was
            cancelled, stopped at a resource limit, or skipped locations. */}
        {collection.searchComplete === false && (
          <div className="results-subnote">
            {collection.searchCancelled
              ? 'Search cancelled — results are partial.'
              : collection.searchTruncated
                ? 'Search incomplete — a resource limit was reached before every location could be scanned.'
                : collection.inaccessibleCount && collection.inaccessibleCount > 0
                  ? `Search incomplete — ${collection.inaccessibleCount} location${collection.inaccessibleCount === 1 ? '' : 's'} could not be scanned.`
                  : 'Search incomplete — some locations could not be scanned.'}
          </div>
        )}
        <div className="results-actions">
          <button className="btn secondary" title="Return to previous folder" onClick={() => searchResultsController.close()}>
            <BackIcon size={13} />
            Back to folder
          </button>
          <button className="btn secondary" title="Re-run this search" onClick={() => void searchResultsController.refresh()}>
            <RefreshIcon size={13} />
            Re-run
          </button>
          <button className="btn secondary" title="Clear results" onClick={() => searchResultsController.clear()}>
            <CloseIcon size={13} />
            Clear
          </button>
        </div>
      </div>

      {/* Toolbar: sort / filter / view mode (reuses viewStore) */}
      <div className="explorer-toolbar">
        <div className="toolbar-group">
          <span className="toolbar-sort-icon"><SortIcon size={13} /></span>
          <select
            className="toolbar-select"
            value={sortKey}
            onChange={(e) => useViewStore.getState().setSortKey(e.target.value as SortKey)}
            aria-label="Sort results by"
          >
            {(['name', 'kind', 'size', 'modified'] as SortKey[]).map((k) => (
              <option key={k} value={k}>
                {k === 'name' ? 'Name' : k === 'kind' ? 'Type' : k === 'size' ? 'Size' : 'Modified'}
              </option>
            ))}
          </select>
          <button
            className="icon-btn"
            title={sortDir === 'asc' ? 'Ascending — click for descending' : 'Descending — click for ascending'}
            onClick={() => useViewStore.getState().toggleSortDir()}
          >
            <ChevronDownIcon size={13} className={sortDir === 'desc' ? 'sort-desc' : ''} />
          </button>
        </div>

        <div className="toolbar-group toolbar-filter">
          <FilterIcon size={13} />
          <input
            className="toolbar-input"
            placeholder="Filter results…"
            value={filter}
            onChange={(e) => useViewStore.getState().setFilter(e.target.value)}
            aria-label="Filter results"
          />
          {filter && (
            <button className="mini-btn" title="Clear filter" onClick={() => useViewStore.getState().setFilter('')}>
              ×
            </button>
          )}
        </div>

        <div className="toolbar-spacer" />

        <div className="toolbar-group toolbar-count" aria-live="polite">
          {entries.length > 0 && (
            <button
              className="select-all-btn"
              title={allSelected ? 'Clear selection' : 'Select all'}
              onClick={() => (allSelected ? searchResultsController.clearSelection() : useSearchResultsStore.getState().setSelection(entries.map((e) => e.path)))}
            >
              {allSelected ? 'Deselect all' : `Select all · ${entries.length}`}
            </button>
          )}
          {selectedPaths.length > 0 && <span className="selection-count">{selectedPaths.length} selected</span>}
        </div>

        <div className="toolbar-group">
          <button className={`icon-btn${viewMode === 'grid' ? ' active' : ''}`} title="Grid view" onClick={() => useViewStore.getState().setViewMode('grid')}>
            <span className="view-glyph">▦</span>
          </button>
          <button className={`icon-btn${viewMode === 'list' ? ' active' : ''}`} title="List view" onClick={() => useViewStore.getState().setViewMode('list')}>
            <span className="view-glyph">☰</span>
          </button>
        </div>
      </div>

      {/* Body */}
      <div
        className={`entry-list results-body ${viewMode === 'grid' && !isDuplicates && !isAnalytical ? 'grid-view' : 'list-view'}`}
        tabIndex={0}
        onContextMenu={handleContextMenu(null)}
        onClick={(e) => {
          if (e.target === e.currentTarget) searchResultsController.clearSelection();
        }}
      >
        {showEmpty && (
          <EmptyState
            icon={<SearchIcon size={24} />}
            title="No matching items found"
            hint="The agent found nothing for this request in the searched scope."
          />
        )}
        {showFilterEmpty && (
          <EmptyState
            icon={<FilterIcon size={22} />}
            title="No items match the filter"
            hint={`Nothing named "${filter}" in these results.`}
            action={
              <button className="btn secondary" onClick={() => useViewStore.getState().setFilter('')}>
                Clear filter
              </button>
            }
          />
        )}

        {/* Analytical results: metric rows */}
        {isAnalytical && collection.analytical && (
          <div className="analytical-grid">
            {collection.analytical.map((row) => (
              <div key={row.label} className="analytical-row">
                <span className="analytical-label">{row.label}</span>
                <span className="analytical-value">{row.value}</span>
              </div>
            ))}
          </div>
        )}

        {/* Duplicates: grouped by duplicate set */}
        {isDuplicates && collection.duplicateGroups && collection.duplicateGroups.length > 0 && (
          <div className="dup-groups">
            {collection.duplicateGroups.map((group, gi) => (
              <div key={group.hash ?? gi} className="dup-group">
                <div className="dup-group-head">
                  <span className={`dup-group-count ${semClass('warning')}`}>
                    {group.files.length} copies · {formatBytesShort(group.totalSize)}
                  </span>
                  <span className="muted small">hash {String(group.hash ?? '').slice(0, 10)}…</span>
                </div>
                {group.files.map((f) => (
                  <FileListItem key={f.path} {...itemProps(f)} />
                ))}
              </div>
            ))}
          </div>
        )}

        {/* Files / folders / mixed: normal grid or list */}
        {!isAnalytical && !isDuplicates && (
          viewMode === 'grid' ? (
            <div className="file-grid">
              {visibleEntries.map((entry) => (
                <FileCard key={entry.path} {...itemProps(entry)} />
              ))}
            </div>
          ) : (
            visibleEntries.map((entry) => <FileListItem key={entry.path} {...itemProps(entry)} />)
          )
        )}

        {/* Favorite toggle in header for single selection */}
        {selectedPaths.length === 1 && (
          <div className="results-fav-row">
            <button
              className={`btn secondary${favorites.includes(selectedPaths[0]) ? ' active-fav' : ''}`}
              onClick={() => {
                const p = selectedPaths[0];
                if (favorites.includes(p)) {
                  void favoritesController.remove(p);
                } else {
                  void favoritesController.add(p);
                }
              }}
            >
              <StarIcon size={13} filled={favorites.includes(selectedPaths[0])} />
              {favorites.includes(selectedPaths[0]) ? 'Remove from favorites' : 'Add to favorites'}
            </button>
          </div>
        )}

        {menu && (
          <ContextMenu
            x={menu.x}
            y={menu.y}
            items={menuItems}
            onAction={(id) => runMenuAction(id)}
            onClose={() => setMenu(null)}
          />
        )}
      </div>

      {!showEmpty && visibleEntries.length > 0 && (
        <div className="explorer-count muted small" aria-live="polite">
          {visibleEntries.length} of {entries.length} result{entries.length === 1 ? '' : 's'}
        </div>
      )}
      <SelectionSummary selectedPaths={selectedPaths} entries={entries} />
    </div>
  );
}


