import { useEffect, useState } from 'react';
import { useSearchStore } from '../store/searchStore';
import { searchController } from '../controllers/searchController';
import { contentSearchController } from '../controllers/contentSearchController';
import { useContentSearchStore } from '../store/contentSearchStore';
import { useExplorerStore } from '../store/explorerStore';
import { FileEntryIcon } from './components/icons';

const SIZE_UNITS: { key: 'kb' | 'mb' | 'gb'; label: string; mult: number }[] = [
  { key: 'kb', label: 'KB', mult: 1024 },
  { key: 'mb', label: 'MB', mult: 1024 ** 2 },
  { key: 'gb', label: 'GB', mult: 1024 ** 3 }
];

/** Local input state for the size filter rows (text + unit), parsed on search. */
function useSizeFilter(): {
  text: string;
  unit: 'kb' | 'mb' | 'gb';
  setText: (v: string) => void;
  setUnit: (u: 'kb' | 'mb' | 'gb') => void;
  parseBytes: () => number | null;
} {
  const [text, setText] = useState('');
  const [unit, setUnit] = useState<'kb' | 'mb' | 'gb'>('mb');
  const parseBytes = (): number | null => {
    const n = Number.parseFloat(text);
    if (!Number.isFinite(n) || n < 0) return null;
    const mult = SIZE_UNITS.find((u) => u.key === unit)?.mult ?? 1024 ** 2;
    return Math.round(n * mult);
  };
  return { text, unit, setText, setUnit, parseBytes };
}

export function SearchView(): React.JSX.Element {
  const query = useSearchStore((s) => s.query);
  const rootDir = useSearchStore((s) => s.rootDir);
  const ext = useSearchStore((s) => s.ext);
  const includeFiles = useSearchStore((s) => s.includeFiles);
  const includeDirs = useSearchStore((s) => s.includeDirs);
  const results = useSearchStore((s) => s.results);
  const scannedItems = useSearchStore((s) => s.scannedItems);
  const cancelled = useSearchStore((s) => s.cancelled);
  const loading = useSearchStore((s) => s.loading);
  const error = useSearchStore((s) => s.error);
  const searched = useSearchStore((s) => s.searched);
  const activeTab = useExplorerStore((s) => s.tabs.find((t) => t.id === s.activeTabId));
  const minSize = useSizeFilter();
  const maxSize = useSizeFilter();
  const [withinDays, setWithinDays] = useState('');
  const [olderDays, setOlderDays] = useState('');

  // If root not set, default to current explorer directory on mount.
  useEffect(() => {
    if (!rootDir && activeTab) {
      useSearchStore.getState().setRootDir(activeTab.currentDir);
    }
  }, [rootDir, activeTab]);

  return (
    <div className="panel">
      <div className="panel-header">AI Search (local)</div>
      <div className="panel-body">
        <div className="form-row">
          <label className="form-label">Query</label>
          <input
            className="form-input"
            placeholder="Filename or partial name…"
            value={query}
            onChange={(e) => useSearchStore.getState().setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void searchController.runSearch();
            }}
          />
        </div>
        <div className="form-row">
          <label className="form-label">Root</label>
          <input
            className="form-input"
            placeholder="Folder to search (blank = home)"
            value={rootDir}
            onChange={(e) => useSearchStore.getState().setRootDir(e.target.value)}
          />
        </div>
        <div className="form-row">
          <label className="form-label">Extension</label>
          <input
            className="form-input"
            placeholder="e.g. txt (optional)"
            value={ext}
            onChange={(e) => useSearchStore.getState().setExt(e.target.value)}
          />
        </div>
        <div className="form-row checkboxes">
          <label>
            <input
              type="checkbox"
              checked={includeFiles}
              onChange={(e) => useSearchStore.getState().setIncludeFiles(e.target.checked)}
            />
            Files
          </label>
          <label>
            <input
              type="checkbox"
              checked={includeDirs}
              onChange={(e) => useSearchStore.getState().setIncludeDirs(e.target.checked)}
            />
            Folders
          </label>
        </div>
        <div className="search-filter-grid">
          <div className="form-row search-filter-row">
            <label className="form-label" title="Only files at least this large">Min size</label>
            <input
              className="form-input size-input"
              inputMode="decimal"
              placeholder="—"
              value={minSize.text}
              onChange={(e) => minSize.setText(e.target.value)}
            />
            <select className="toolbar-select" value={minSize.unit} onChange={(e) => minSize.setUnit(e.target.value as 'kb' | 'mb' | 'gb')}>
              {SIZE_UNITS.map((u) => (
                <option key={u.key} value={u.key}>{u.label}</option>
              ))}
            </select>
          </div>
          <div className="form-row search-filter-row">
            <label className="form-label" title="Only files at most this large">Max size</label>
            <input
              className="form-input size-input"
              inputMode="decimal"
              placeholder="—"
              value={maxSize.text}
              onChange={(e) => maxSize.setText(e.target.value)}
            />
            <select className="toolbar-select" value={maxSize.unit} onChange={(e) => maxSize.setUnit(e.target.value as 'kb' | 'mb' | 'gb')}>
              {SIZE_UNITS.map((u) => (
                <option key={u.key} value={u.key}>{u.label}</option>
              ))}
            </select>
          </div>
          <div className="form-row search-filter-row">
            <label className="form-label" title="Only files modified in the last N days">Modified within</label>
            <input
              className="form-input size-input"
              inputMode="numeric"
              placeholder="days —"
              value={withinDays}
              onChange={(e) => setWithinDays(e.target.value)}
            />
            <span className="muted small">days</span>
          </div>
          <div className="form-row search-filter-row">
            <label className="form-label" title="Only files not modified in the last N days">Older than</label>
            <input
              className="form-input size-input"
              inputMode="numeric"
              placeholder="days —"
              value={olderDays}
              onChange={(e) => setOlderDays(e.target.value)}
            />
            <span className="muted small">days</span>
          </div>
        </div>
        <div className="form-row">
          <button className="primary" disabled={loading} onClick={() => {
            const st = useSearchStore.getState();
            st.setMinSize(minSize.parseBytes());
            st.setMaxSize(maxSize.parseBytes());
            const within = Number.parseInt(withinDays, 10);
            const older = Number.parseInt(olderDays, 10);
            st.setModifiedWithinDays(Number.isFinite(within) && within > 0 ? within : null);
            st.setNotModifiedInDays(Number.isFinite(older) && older > 0 ? older : null);
            void searchController.runSearch();
          }}>
            {loading ? 'Searching…' : 'Search'}
          </button>
          {loading && (
            <button className="danger" onClick={() => void searchController.cancel()} title="Stop the search; partial results are returned">
              Cancel
            </button>
          )}
          <button onClick={() => useSearchStore.getState().clear()} disabled={loading}>
            Clear
          </button>
        </div>

        {error && <div className="banner error">{error}</div>}
        {!loading && searched && !error && (
          <div className="search-summary muted">
            {searchSummary()}
            {scannedItems > 0 && !cancelled && (
              <span className="search-scanned"> · scanned {scannedItems.toLocaleString()} item{scannedItems === 1 ? '' : 's'}</span>
            )}
          </div>
        )}
        {!loading && searched && !error && results.length === 0 && (
          <div className="empty-hint">No matches found.</div>
        )}

        <div className="result-list">
          {results.map((r) => (
            <div
              key={r.path}
              className="result-row"
              onDoubleClick={() => void searchController.openResult(r.path)}
            >
              <span className="entry-icon"><FileEntryIcon entry={r} size={17} /></span>
              <span className="result-name" title={r.path}>{r.name}</span>
              <span className="result-path muted">{r.path}</span>
              <span className="result-actions">
                <button onClick={() => void searchController.openResult(r.path)}>Open</button>
                <button onClick={() => void searchController.revealResult(r.path)}>Reveal</button>
              </span>
            </div>
          ))}
        </div>

        <div className="muted small-note">
          No AI provider is configured. Search uses fast local name/keyword matching. When an AI provider is
          integrated, results will be ranked by relevance.
        </div>

        {/* ---------- Phase 8: content / text search ---------- */}
        <ContentSearchSection />
      </div>
    </div>
  );
}

/**
 * Honest search summary: a search is NEVER reported as complete when it was
 * cancelled, stopped at a resource limit, or skipped inaccessible locations.
 *
 * - cancelled: "Search cancelled — partial results"
 * - incomplete: "Search incomplete — some locations could not be scanned"
 * - complete + more matches than shown: "Showing 200 of 4,832 matches"
 */
function searchSummary(): string {
  const s = useSearchStore.getState();
  const shown = s.results.length;
  if (s.cancelled) {
    return `Search cancelled — showing ${shown} of ${s.totalFound} match${s.totalFound === 1 ? '' : 'es'} (partial)`;
  }
  if (!s.searchComplete) {
    const why = s.truncated
      ? 'a resource limit was reached'
      : s.inaccessibleCount > 0
        ? `${s.inaccessibleCount} location${s.inaccessibleCount === 1 ? '' : 's'} could not be scanned`
        : 'the scan was interrupted';
    return `Search incomplete — ${why}. ${shown} of ${s.totalFound} match${s.totalFound === 1 ? '' : 'es'} shown`;
  }
  if (s.hasMore) {
    return `Showing ${shown} of ${s.totalFound} match${s.totalFound === 1 ? '' : 'es'}`;
  }
  return `${s.totalFound} result${s.totalFound === 1 ? '' : 's'}`;
}

function ContentSearchSection(): React.JSX.Element {
  const query = useContentSearchStore((s) => s.query);
  const rootDir = useContentSearchStore((s) => s.rootDir);
  const indexStats = useContentSearchStore((s) => s.indexStats);
  const matches = useContentSearchStore((s) => s.matches);
  const totalFound = useContentSearchStore((s) => s.totalFound);
  const truncated = useContentSearchStore((s) => s.truncated);
  const loading = useContentSearchStore((s) => s.loading);
  const building = useContentSearchStore((s) => s.building);
  const error = useContentSearchStore((s) => s.error);
  const searched = useContentSearchStore((s) => s.searched);

  useEffect(() => {
    void contentSearchController.refreshStats();
  }, []);

  return (
    <div className="content-search-section">
      <h4 className="section-title">Search inside file contents (local)</h4>
      <p className="muted small">
        Indexes text, code, Office documents and PDFs in the chosen folder, then finds files whose
        content matches. Everything stays on this PC.
      </p>
      <div className="form-row">
        <input
          className="form-input"
          placeholder="Phrase inside files, e.g. database migration"
          value={query}
          onChange={(e) => useContentSearchStore.getState().setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void contentSearchController.runSearch();
          }}
        />
      </div>
      <div className="form-row">
        <input
          className="form-input"
          placeholder="Folder to index + search (blank = current folder)"
          value={rootDir}
          onChange={(e) => useContentSearchStore.getState().setRootDir(e.target.value)}
        />
      </div>
      <div className="form-row">
        <button className="primary" disabled={loading || building} onClick={() => void contentSearchController.runSearch()}>
          {building ? 'Indexing…' : loading ? 'Searching…' : 'Search contents'}
        </button>
        <button disabled={loading || building} onClick={() => void contentSearchController.clearIndex()}>
          Clear index
        </button>
      </div>
      {indexStats && (
        <div className="muted small-note">
          Local index: {indexStats.files.toLocaleString()} file(s) · {Math.round(indexStats.bytes / 1024).toLocaleString()} KB text
          · scope: {indexStats.roots.join(', ') || 'none yet'}
        </div>
      )}
      {error && <div className="banner error">{error}</div>}
      {!loading && !building && searched && !error && (
        <div className="search-summary muted">
          {totalFound} content match{totalFound === 1 ? '' : 'es'}
          {truncated ? ' (results truncated)' : ''}
        </div>
      )}
      {!loading && !building && searched && !error && matches.length === 0 && (
        <div className="empty-hint">No files whose content matches. Try a different phrase or re-index the folder.</div>
      )}
      <div className="result-list">
        {matches.map((m) => (
          <div key={m.path} className="result-row">
            <span className="entry-icon"><FileEntryIcon entry={m} size={17} /></span>
            <span className="result-name" title={m.path}>{m.name}</span>
            <span className="entry-note" title={`${m.matchedTerms.join(', ')} — ${m.snippet}`}>
              {m.matchedTerms.join(', ')} — {m.snippet}
            </span>
            <span className="result-actions">
              <button onClick={() => void searchController.openResult(m.path)}>Open</button>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
