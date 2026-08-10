import { useViewStore, type SortKey } from '../../store/viewStore';
import { useExplorerStore } from '../../store/explorerStore';
import { explorerController } from '../../controllers/explorerController';
import { favoritesController } from '../../controllers/favoritesController';
import { FilterIcon, SortIcon, StarIcon, ChevronDownIcon } from './icons';

const SORT_OPTIONS: { key: SortKey; label: string }[] = [
  { key: 'name', label: 'Name' },
  { key: 'kind', label: 'Type' },
  { key: 'size', label: 'Size' },
  { key: 'modified', label: 'Modified' }
];

export function ExplorerToolbar(): React.JSX.Element {
  const sortKey = useViewStore((s) => s.sortKey);
  const setSortKey = useViewStore((s) => s.setSortKey);
  const sortDir = useViewStore((s) => s.sortDir);
  const toggleSortDir = useViewStore((s) => s.toggleSortDir);
  const filter = useViewStore((s) => s.filter);
  const setFilter = useViewStore((s) => s.setFilter);
  const tab = useExplorerStore((s) => s.tabs.find((t) => t.id === s.activeTabId));

  const selectedCount = tab?.selectedPaths.length ?? 0;
  const total = tab?.entries.length ?? 0;
  const allSelected = tab !== undefined && total > 0 && selectedCount === total;

  return (
    <div className="explorer-toolbar">
      <div className="toolbar-group">
        <span className="toolbar-sort-icon"><SortIcon size={13} /></span>
        <select
          className="toolbar-select"
          value={sortKey}
          onChange={(e) => setSortKey(e.target.value as SortKey)}
          aria-label="Sort by"
        >
          {SORT_OPTIONS.map((o) => (
            <option key={o.key} value={o.key}>
              {o.label}
            </option>
          ))}
        </select>
        <button
          className="icon-btn"
          title={sortDir === 'asc' ? 'Ascending — click for descending' : 'Descending — click for ascending'}
          onClick={toggleSortDir}
        >
          <ChevronDownIcon size={13} className={sortDir === 'desc' ? 'sort-desc' : ''} />
        </button>
      </div>

      <div className="toolbar-group toolbar-filter">
        <FilterIcon size={13} />
        <input
          className="toolbar-input"
          placeholder="Filter items…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          aria-label="Filter visible items"
        />
        {filter && (
          <button className="mini-btn" title="Clear filter" onClick={() => setFilter('')}>
            ×
          </button>
        )}
      </div>

      <div className="toolbar-spacer" />

      <div className="toolbar-group toolbar-count" aria-live="polite">
        {total > 0 ? (
          <button className="select-all-btn" title={allSelected ? 'Clear selection' : 'Select all (Ctrl+A)'} onClick={() => (allSelected ? explorerController.clearSelection() : useExplorerStore.getState().setActiveSelection(tab?.entries.map((e) => e.path) ?? []))}>
            {allSelected ? 'Deselect all' : `Select all · ${total}`}
          </button>
        ) : (
          <span className="muted small">Empty folder</span>
        )}
        {selectedCount > 0 && <span className="selection-count">{selectedCount} selected</span>}
      </div>

      <div className="toolbar-group">
        <button className="icon-btn" title="Add current folder to favorites" onClick={() => void favoritesController.addCurrentDir()}>
          <StarIcon size={14} />
        </button>
      </div>
    </div>
  );
}
