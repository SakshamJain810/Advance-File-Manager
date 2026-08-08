import { useExplorerStore } from '../store/explorerStore';
import { useAnalyticsStore } from '../store/analyticsStore';
import { analyticsController } from '../controllers/analyticsController';

function formatSize(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  if (size < 1024 * 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  return `${(size / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function AnalyticsView(): React.JSX.Element {
  const activeTab = useExplorerStore((s) => s.tabs.find((t) => t.id === s.activeTabId));
  const analytics = useAnalyticsStore((s) => s.analytics);
  const loading = useAnalyticsStore((s) => s.loadingAnalytics);
  const error = useAnalyticsStore((s) => s.errorAnalytics);

  return (
    <div className="panel">
      <div className="panel-header">Analytics</div>
      <div className="panel-body">
        <div className="form-row">
          <button
            className="primary"
            disabled={loading || !activeTab}
            onClick={() => void analyticsController.analyze(activeTab?.currentDir ?? null)}
          >
            {loading ? 'Scanning…' : `Analyze ${activeTab ? `"${activeTab.currentDir}"` : 'folder'}`}
          </button>
          <button onClick={() => analyticsController.clear()} disabled={loading}>
            Clear
          </button>
        </div>
        {error && <div className="banner error">{error}</div>}
        {analytics && (
          <div>
            <div className="stats">
              <div className="stat">
                <div className="stat-value">{analytics.totalFiles}</div>
                <div className="stat-label">Files</div>
              </div>
              <div className="stat">
                <div className="stat-value">{analytics.totalDirs}</div>
                <div className="stat-label">Folders</div>
              </div>
              <div className="stat">
                <div className="stat-value">{formatSize(analytics.totalSize)}</div>
                <div className="stat-label">Total size</div>
              </div>
            </div>
            {analytics.truncated && (
              <div className="muted small-note">Scan truncated after too many entries; results are a partial view.</div>
            )}
            <h4>Top extensions by size</h4>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Extension</th>
                  <th>Count</th>
                  <th>Size</th>
                </tr>
              </thead>
              <tbody>
                {analytics.byExtension.map((row) => (
                  <tr key={row.ext}>
                    <td>{row.ext}</td>
                    <td>{row.count}</td>
                    <td>{formatSize(row.size)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <h4>Largest files</h4>
            <table className="data-table">
              <thead>
                <tr>
                  <th>File</th>
                  <th>Size</th>
                </tr>
              </thead>
              <tbody>
                {analytics.largestFiles.map((f) => (
                  <tr key={f.path}>
                    <td title={f.path}>{f.name}</td>
                    <td>{formatSize(f.size)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <h4>Recently modified</h4>
            <table className="data-table">
              <thead>
                <tr>
                  <th>File</th>
                  <th>Modified</th>
                </tr>
              </thead>
              <tbody>
                {analytics.recentFiles.map((f) => (
                  <tr key={f.path}>
                    <td title={f.path}>{f.name}</td>
                    <td>{new Date(f.modified).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!analytics && !loading && !error && (
          <div className="empty-hint">Run an analysis to see stats about the current folder.</div>
        )}
      </div>
    </div>
  );
}
