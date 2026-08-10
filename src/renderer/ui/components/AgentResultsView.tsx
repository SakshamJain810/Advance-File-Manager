import { useMemo, useState } from 'react';
import { useSearchResultsStore } from '../../store/searchResultsStore';
import { useViewStore, type SortKey, type SortDir } from '../../store/viewStore';
import { useToastStore } from '../../store/toastStore';
import { searchResultsController } from '../../controllers/searchResultsController';
import { explorerController } from '../../controllers/explorerController';
import { useFavoritesStore } from '../../store/favoritesStore';
import { favoritesController } from '../../controllers/favoritesController';
import { buildContextMenu, type ContextMenuItem } from '../../services/contextMenuService';
import type { FileEntry } from '../../../shared/types';
import { FileCard } from './FileCard';
import { FileListItem } from './FileListItem';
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
          targetIsDirectory: menu.target?.kind === 'directory'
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
    switch (id) {
      case 'open':
        if (menu.target.kind === 'directory') void searchResultsController.openEntry(menu.target);
        break;
      case 'openInNewTab':
        if (menu.target.kind === 'directory') {
          void explorerController.openInNewTab(menu.target.path);
        }
        break;
      case 'openLocation':
        void searchResultsController.openLocation(menu.target);
        break;
      case 'rename':
        searchResultsController.beginRename(menu.target.path);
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
      case 'delete':
        void searchResultsController.deleteSelection();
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
          <span>{entries.length} item{entries.length === 1 ? '' : 's'}</span>
          {collection.totalSize > 0 && <span>· {formatBytesShort(collection.totalSize)}</span>}
          {collection.scope && <span className="results-scope" title={collection.scope}>· {collection.scope}</span>}
          {collection.durationMs > 0 && <span>· {collection.durationMs} ms</span>}
        </div>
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

      {!showEmpty && visibleEntries.length > 0 && (
        <div className="explorer-count muted small" aria-live="polite">
          {visibleEntries.length} of {entries.length} result{entries.length === 1 ? '' : 's'}
        </div>
      )}
      <SelectionSummary selectedPaths={selectedPaths} entries={entries} />
    </div>
  );
}


