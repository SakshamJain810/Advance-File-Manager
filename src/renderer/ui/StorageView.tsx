import { useEffect, useState } from 'react';
import { filesystemService } from '../services/filesystemService';
import { explorerController } from '../controllers/explorerController';
import { formatBytes, type DriveInfo, type FolderVisualization, type StorageTrend, type StorageVisualization } from '../../shared/agentTypes';
import { StorageBar, formatBytesShort } from './components/StorageBar';
import { EmptyState } from './components/EmptyState';
import { DriveIcon, RefreshIcon } from './components/icons';

/**
 * Phase 21 — real filesystem visualization. Every number comes from real
 * scans (statfs for drives, budget-capped folder analysis). No fake
 * percentages; trend prediction only appears with real history. Clicking a
 * folder/file opens the corresponding real Explorer location.
 */
export function StorageView(): React.JSX.Element {
  const [storage, setStorage] = useState<StorageVisualization | null>(null);
  const [folder, setFolder] = useState<FolderVisualization | null>(null);
  const [trend, setTrend] = useState<StorageTrend | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async (drivePath?: string): Promise<void> => {
    setLoading(true);
    setError(null);
    const [sv, tv] = await Promise.all([filesystemService.agentStorageVisualization(), filesystemService.agentStorageTrend()]);
    if (sv.ok && sv.data) setStorage(sv.data);
    if (tv.ok && tv.data) setTrend(tv.data);
    const target = drivePath ?? selected ?? sv.data?.drives.find((d) => d.drive.available)?.drive.path ?? null;
    if (target) {
      const fv = await filesystemService.agentFolderVisualization(target);
      if (fv.ok && fv.data) setFolder(fv.data);
      setSelected(target);
    }
    setLoading(false);
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function selectDrive(drive: DriveInfo): Promise<void> {
    setSelected(drive.path);
    setLoading(true);
    const fv = await filesystemService.agentFolderVisualization(drive.path);
    if (fv.ok && fv.data) setFolder(fv.data);
    setLoading(false);
  }

  const available = storage?.drives.filter((d) => d.drive.available) ?? [];
  const totalPct = storage && storage.totalCapacity > 0 ? storage.totalUsed / storage.totalCapacity : 0;

  return (
    <div className="panel thispc-panel">
      <div className="panel-header">
        <span>Storage</span>
        <button className="icon-btn" title="Refresh (real data)" disabled={loading} onClick={() => void load()}>
          <RefreshIcon size={14} />
        </button>
      </div>
      <div className="panel-body">
        {error && <div className="banner error">{error}</div>}
        {loading && !storage && <EmptyState title="Reading real drive data…" tone="executing" />}

        {storage && (
          <>
            <div className="stats">
              <div className="stat">
                <div className="stat-value">{formatBytes(storage.totalUsed)}</div>
                <div className="stat-label">Used</div>
              </div>
              <div className="stat">
                <div className="stat-value">{formatBytes(storage.totalCapacity)}</div>
                <div className="stat-label">Capacity</div>
              </div>
              <div className="stat">
                <div className="stat-value">{Math.round(totalPct * 100)}%</div>
                <div className="stat-label">Used</div>
              </div>
            </div>

            <div className="drive-summary">
              {available.length === 0 && <div className="empty-hint">No accessible drives.</div>}
              {available.map(({ drive, usage }) => {
                const pct = usage ? usage.percentUsed / 100 : 0;
                return (
                  <button
                    key={drive.letter}
                    className={`drive-summary-row${selected === drive.path ? ' selected' : ''}`}
                    onClick={() => void selectDrive(drive)}
                  >
                    <span className="drive-summary-icon"><DriveIcon size={16} /></span>
                    <span className="drive-summary-label">{drive.label}</span>
                    <StorageBar percent={pct} size="sm" />
                    <span className={`drive-summary-pct${pct >= 0.92 ? ' danger' : pct >= 0.8 ? ' warn' : ''}`}>
                      {Math.round(pct * 100)}%
                    </span>
                    <span className="drive-summary-free muted small">{formatBytesShort(drive.free ?? 0)} free</span>
                  </button>
                );
              })}
            </div>

            {/* Trend — honest real history only */}
            <h4 className="dashboard-h4">Storage growth</h4>
            {trend && trend.unavailableReason ? (
              <div className="trend-note muted">{trend.unavailableReason}</div>
            ) : trend && trend.growthPerDay !== null ? (
              <div className="trend-card">
                <div className="trend-row">
                  <span className="k">Growth</span>
                  <span>{formatBytes(trend.growthPerDay)}/day</span>
                </div>
                <div className="trend-row">
                  <span className="k">Time to 5% free</span>
                  <span>{trend.daysToLow === null ? '—' : trend.daysToLow <= 0 ? 'Now' : `≈ ${trend.daysToLow} days`}</span>
                </div>
                <div className="trend-row">
                  <span className="k">Measurements</span>
                  <span>{trend.samples}</span>
                </div>
              </div>
            ) : (
              <div className="muted small">Not enough history yet — record samples from the Dashboard.</div>
            )}

            {/* Folder visualization for the selected drive — real scan data */}
            <h4 className="dashboard-h4">
              {selected ? `Inside ${selected}` : 'Folder analysis'}
              {selected && (
                <button className="mini-btn" title="Open this folder in Explorer" onClick={() => void explorerController.openDirectory(selected)}>
                  Open in Explorer
                </button>
              )}
            </h4>
            {loading && !folder && <div className="muted small">Analyzing folder…</div>}
            {folder && (
              <div className="storage-viz">
                <div className="viz-facts">
                  <span>{formatBytesShort(folder.totalSize)} total</span>
                  <span>{folder.totalFiles} files</span>
                  <span>{folder.totalDirs} folders</span>
                  {folder.truncated && <span className="status-tag">scan truncated at budget</span>}
                </div>

                <div className="viz-section-label">Largest folders</div>
                <div className="viz-bars">
                  {folder.largestFolders.length === 0 && <div className="muted small">No folder data.</div>}
                  {folder.largestFolders.slice(0, 6).map((f) => (
                    <VizBar
                      key={f.path}
                      label={f.name}
                      bytes={f.size}
                      max={folder.largestFolders[0]?.size ?? f.size}
                      onClick={() => void explorerController.openDirectory(f.path)}
                    />
                  ))}
                </div>

                <div className="viz-section-label">Largest files</div>
                <div className="viz-bars">
                  {folder.largestFiles.length === 0 && <div className="muted small">No file data.</div>}
                  {folder.largestFiles.slice(0, 6).map((f) => (
                    <VizBar
                      key={f.path}
                      label={f.name}
                      bytes={f.size}
                      max={folder.largestFiles[0]?.size ?? f.size}
                      onClick={() => void explorerController.openDirectory(f.path.replace(/[\\/][^\\/]*$/, ''))}
                    />
                  ))}
                </div>

                <div className="viz-section-label">File types</div>
                <div className="viz-bars">
                  {folder.fileTypes.length === 0 && <div className="muted small">No type data.</div>}
                  {folder.fileTypes.slice(0, 6).map((t) => (
                    <VizBar key={t.ext} label={t.ext} bytes={t.size} max={folder.fileTypes[0]?.size ?? t.size} />
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function VizBar({ label, bytes, max, onClick }: {
  label: string;
  bytes: number;
  max: number;
  onClick?: () => void;
}): React.JSX.Element {
  const width = max > 0 ? Math.max(2, Math.round((bytes / max) * 100)) : 0;
  const Comp = onClick ? 'button' : 'div';
  return (
    <Comp className="viz-bar" onClick={onClick} title={`${label} — ${formatBytesShort(bytes)}`}>
      <span className="viz-bar-label" title={label}>{label}</span>
      <span className="viz-bar-track">
        <span className="viz-bar-fill" style={{ width: `${width}%` }} />
      </span>
      <span className="viz-bar-value">{formatBytesShort(bytes)}</span>
    </Comp>
  );
}
