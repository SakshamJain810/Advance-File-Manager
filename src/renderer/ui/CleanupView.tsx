import { useState } from 'react';
import { useExplorerStore } from '../store/explorerStore';
import { useAnalyticsStore } from '../store/analyticsStore';
import { analyticsController } from '../controllers/analyticsController';
import { explorerController } from '../controllers/explorerController';

function formatSize(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  if (size < 1024 * 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  return `${(size / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function CleanupView(): React.JSX.Element {
  const activeTab = useExplorerStore((s) => s.tabs.find((t) => t.id === s.activeTabId));
  const cleanup = useAnalyticsStore((s) => s.cleanup);
  const loading = useAnalyticsStore((s) => s.loadingCleanup);
  const error = useAnalyticsStore((s) => s.errorCleanup);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [completedNote, setCompletedNote] = useState<string | null>(null);

  const toggle = (p: string) => {
    const next = new Set(checked);
    if (next.has(p)) next.delete(p);
    else next.add(p);
    setChecked(next);
  };

  const deleteSelected = async () => {
    const paths = [...checked];
    if (paths.length === 0) return;
    await explorerController.deleteSelection(paths);
    setChecked(new Set());
    setCompletedNote(`Deleted ${paths.length} item(s).`);
    // Rescan after delete
    if (activeTab) {
      await analyticsController.findCleanup(activeTab.currentDir);
    }
  };

  return (
    <div className="panel">
      <div className="panel-header">Cleanup</div>
      <div className="panel-body">
        <div className="form-row">
          <button
            className="primary"
            disabled={loading || !activeTab}
            onClick={() => {
              setChecked(new Set());
              setCompletedNote(null);
              void analyticsController.findCleanup(activeTab?.currentDir ?? null);
            }}
          >
            {loading ? 'Scanning…' : `Scan ${activeTab ? `"${activeTab.currentDir}"` : 'folder'}`}
          </button>
          <button
            className="danger"
            disabled={checked.size === 0 || loading}
            onClick={() => void deleteSelected()}
          >
            Delete selected ({checked.size})
          </button>
          <button onClick={() => analyticsController.clear()} disabled={loading}>
            Clear
          </button>
        </div>
        {error && <div className="banner error">{error}</div>}
        {completedNote && !error && <div className="banner ok">{completedNote}</div>}
        {cleanup && (
          <div className="result-list">
            {cleanup.truncated && (
              <div className="muted small-note">Scan truncated; results are a partial view.</div>
            )}
            {cleanup.candidates.length === 0 && <div className="empty-hint">Nothing to clean.</div>}
            {cleanup.candidates.map((c) => (
              <div key={c.path} className="result-row cleanup-row">
                <input
                  type="checkbox"
                  checked={checked.has(c.path)}
                  onChange={() => toggle(c.path)}
                />
                <span className="badge">{c.category}</span>
                <span className="result-name" title={c.path}>
                  {c.name}
                </span>
                <span className="muted">{formatSize(c.size)}</span>
                <span className="muted small">{c.reason}</span>
              </div>
            ))}
          </div>
        )}
        {!cleanup && !loading && !error && (
          <div className="empty-hint">Scan the current folder to find large, temporary, old, or empty items.</div>
        )}
        <div className="muted small-note">
          Nothing is deleted automatically. You must select items and confirm.
        </div>
      </div>
    </div>
  );
}
