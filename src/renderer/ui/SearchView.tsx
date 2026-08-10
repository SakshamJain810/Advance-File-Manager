import { useEffect } from 'react';
import { useSearchStore } from '../store/searchStore';
import { searchController } from '../controllers/searchController';
import { useExplorerStore } from '../store/explorerStore';
import { FileEntryIcon } from './components/icons';

export function SearchView(): React.JSX.Element {
  const query = useSearchStore((s) => s.query);
  const rootDir = useSearchStore((s) => s.rootDir);
  const ext = useSearchStore((s) => s.ext);
  const includeFiles = useSearchStore((s) => s.includeFiles);
  const includeDirs = useSearchStore((s) => s.includeDirs);
  const results = useSearchStore((s) => s.results);
  const totalFound = useSearchStore((s) => s.totalFound);
  const truncated = useSearchStore((s) => s.truncated);
  const loading = useSearchStore((s) => s.loading);
  const error = useSearchStore((s) => s.error);
  const searched = useSearchStore((s) => s.searched);
  const activeTab = useExplorerStore((s) => s.tabs.find((t) => t.id === s.activeTabId));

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
        <div className="form-row">
          <button className="primary" disabled={loading} onClick={() => void searchController.runSearch()}>
            {loading ? 'Searching…' : 'Search'}
          </button>
          <button onClick={() => useSearchStore.getState().clear()} disabled={loading}>
            Clear
          </button>
        </div>

        {error && <div className="banner error">{error}</div>}
        {!loading && searched && !error && (
          <div className="search-summary muted">
            {totalFound} result{totalFound === 1 ? '' : 's'}
            {truncated ? ' (showing first 200, scan truncated)' : ''}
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
      </div>
    </div>
  );
}
