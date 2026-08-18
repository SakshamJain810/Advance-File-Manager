import { useState } from 'react';
import {
  useViewStore,
  type DetailsColumnKey,
  type GroupBy,
  type SortKey,
  type ViewMode,
  DETAILS_COLUMN_LABELS
} from '../../store/viewStore';
import { useExplorerStore } from '../../store/explorerStore';
import { explorerController } from '../../controllers/explorerController';
import { favoritesController } from '../../controllers/favoritesController';
import { FilterIcon, StarIcon, ChevronDownIcon, GridIcon, ListIcon, PlusIcon, CopyIcon, CutIcon, PasteIcon, TrashIcon, FolderIcon, FileGenericIcon } from './icons';

const SORT_OPTIONS: { key: SortKey; label: string }[] = [
  { key: 'name', label: 'Name' },
  { key: 'kind', label: 'Type' },
  { key: 'size', label: 'Size' },
  { key: 'modified', label: 'Modified' },
  { key: 'created', label: 'Created' }
];

const GROUP_OPTIONS: { key: GroupBy; label: string }[] = [
  { key: 'none', label: 'No grouping' },
  { key: 'type', label: 'Group by type' },
  { key: 'extension', label: 'Group by extension' },
  { key: 'size', label: 'Group by size' },
  { key: 'date', label: 'Group by date' }
];

const VIEW_MODES: { key: ViewMode; label: string; title: string; icon: 'grid' | 'list' | 'details' }[] = [
  { key: 'grid', label: 'Grid', title: 'Grid view', icon: 'grid' },
  { key: 'list', label: 'List', title: 'List view', icon: 'list' },
  { key: 'details', label: 'Details', title: 'Details view (more columns)', icon: 'details' }
];

export function ExplorerToolbar(): React.JSX.Element {
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const sortKey = useViewStore((s) => s.sortKey);
  const setSortKey = useViewStore((s) => s.setSortKey);
  const sortDir = useViewStore((s) => s.sortDir);
  const toggleSortDir = useViewStore((s) => s.toggleSortDir);
  const filter = useViewStore((s) => s.filter);
  const setFilter = useViewStore((s) => s.setFilter);
  const viewMode = useViewStore((s) => s.viewMode);
  const setViewMode = useViewStore((s) => s.setViewMode);
  const groupBy = useViewStore((s) => s.groupBy);
  const setGroupBy = useViewStore((s) => s.setGroupBy);
  const detailsColumns = useViewStore((s) => s.detailsColumns);
  const setDetailsColumn = useViewStore((s) => s.setDetailsColumn);
  const tab = useExplorerStore((s) => s.tabs.find((t) => t.id === s.activeTabId));
  const clipboardOperation = useExplorerStore((s) => s.clipboardOperation);
  const clipboardPaths = useExplorerStore((s) => s.clipboardPaths);

  const selectedCount = tab?.selectedPaths.length ?? 0;
  const total = tab?.entries.length ?? 0;
  const allSelected = tab !== undefined && total > 0 && selectedCount === total;
  const hasClipboard = clipboardOperation !== null && clipboardPaths.length > 0;

  return (
    <div className="explorer-toolbar">
      {/* New / Cut / Copy / Paste / Delete — all wired to the real controller */}
      <div className="toolbar-group toolbar-actions">
        <div className="toolbar-new-wrap" onMouseLeave={() => setNewOpen(false)}>
          <button
            className={`btn toolbar-new-btn${newOpen ? ' active' : ''}`}
            title="Create a new item"
            aria-expanded={newOpen}
            onClick={() => setNewOpen(!newOpen)}
          >
            <PlusIcon size={13} />
            <span>New</span>
            <ChevronDownIcon size={11} />
          </button>
          {newOpen && (
            <div className="toolbar-new-popover">
              <button
                className="toolbar-new-option"
                onClick={() => {
                  setNewOpen(false);
                  void explorerController.newFolder();
                }}
              >
                <FolderIcon size={13} />
                <span>New Folder</span>
              </button>
              <button
                className="toolbar-new-option"
                onClick={() => {
                  setNewOpen(false);
                  explorerController.openNewFile();
                }}
              >
                <FileGenericIcon size={13} />
                <span>New File</span>
              </button>
            </div>
          )}
        </div>
        <button
          className="icon-btn"
          title="Cut (Ctrl+X)"
          disabled={selectedCount === 0}
          onClick={() => explorerController.cutSelection()}
        >
          <CutIcon size={14} />
        </button>
        <button
          className="icon-btn"
          title="Copy (Ctrl+C)"
          disabled={selectedCount === 0}
          onClick={() => explorerController.copySelection()}
        >
          <CopyIcon size={14} />
        </button>
        <button
          className="icon-btn"
          title="Paste (Ctrl+V)"
          disabled={!hasClipboard}
          onClick={() => void explorerController.paste()}
        >
          <PasteIcon size={14} />
        </button>
        <button
          className="icon-btn"
          title="Delete (Del)"
          disabled={selectedCount === 0}
          onClick={() => void explorerController.deleteSelection()}
        >
          <TrashIcon size={14} />
        </button>
      </div>

      <div className="toolbar-divider" aria-hidden="true" />

      <div className="toolbar-group">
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

      <div className="toolbar-group">
        <select
          className="toolbar-select"
          value={groupBy}
          onChange={(e) => setGroupBy(e.target.value as GroupBy)}
          aria-label="Group by"
        >
          {GROUP_OPTIONS.map((o) => (
            <option key={o.key} value={o.key}>
              {o.label}
            </option>
          ))}
        </select>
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

      <div className="toolbar-group toolbar-count" aria-live="polite">
        {total > 0 ? (
          <button className="select-all-btn" title={allSelected ? 'Clear selection' : 'Select all (Ctrl+A)'} onClick={() => (allSelected ? explorerController.clearSelection() : useExplorerStore.getState().setActiveSelection(tab?.entries.map((e) => e.path) ?? []))}>
            {allSelected ? 'Deselect all' : 'Select all'}
          </button>
        ) : (
          <span className="muted small">Empty folder</span>
        )}
        {selectedCount > 0 && <span className="selection-count">{selectedCount} selected</span>}
      </div>

      <div className="toolbar-group">
        {VIEW_MODES.map((m) => (
          <button
            key={m.key}
            className={`icon-btn${viewMode === m.key ? ' active' : ''}`}
            title={m.title}
            aria-label={m.label}
            onClick={() => setViewMode(m.key)}
          >
            {m.icon === 'grid' ? <GridIcon size={14} /> : m.icon === 'list' ? <ListIcon size={14} /> : <span className="view-glyph">≡</span>}
          </button>
        ))}
        <button className="icon-btn" title="Add current folder to favorites" onClick={() => void favoritesController.addCurrentDir()}>
          <StarIcon size={14} />
        </button>
        {viewMode === 'details' && (
          <div className="toolbar-columns-wrap">
            <button
              className={`icon-btn${columnsOpen ? ' active' : ''}`}
              title="Choose Details columns"
              aria-expanded={columnsOpen}
              onClick={() => setColumnsOpen(!columnsOpen)}
            >
              <span className="view-glyph">☰</span>
            </button>
            {columnsOpen && (
              <div className="toolbar-columns-popover" onMouseLeave={() => setColumnsOpen(false)}>
                <div className="toolbar-popover-title">Details columns</div>
                {(Object.keys(DETAILS_COLUMN_LABELS) as DetailsColumnKey[]).map((key) => (
                  <label key={key} className="toolbar-column-option">
                    <input
                      type="checkbox"
                      checked={detailsColumns[key]}
                      onChange={(e) => setDetailsColumn(key, e.target.checked)}
                    />
                    {DETAILS_COLUMN_LABELS[key]}
                  </label>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
