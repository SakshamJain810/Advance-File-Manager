import { useEffect, useState } from 'react';
import { useDrivesStore } from '../store/drivesStore';
import { useFavoritesStore } from '../store/favoritesStore';
import { favoritesController } from '../controllers/favoritesController';
import { filesystemService } from '../services/filesystemService';
import { explorerController } from '../controllers/explorerController';
import { useNavigationStore } from '../store/navigationStore';
import { formatBytes } from '../../shared/agentTypes';
import type { StorageTrend } from '../../shared/agentTypes';
import { StorageBar } from './components/StorageBar';
import { DriveIcon, FolderIcon, SettingsIcon, RefreshIcon } from './components/icons';
import { CopilotPanel } from './components/CopilotPanel';

export function DashboardView(): React.JSX.Element {
  const drives = useDrivesStore((s) => s.drives);
  const favorites = useFavoritesStore((s) => s.favorites);
  const [trend, setTrend] = useState<StorageTrend | null>(null);
  const [trendLoading, setTrendLoading] = useState(false);
  const setRoute = useNavigationStore((s) => s.setRoute);

  useEffect(() => {
    // Intentional: refresh the trend once on mount.
    void refreshTrend();
  }, []);

  async function refreshTrend(): Promise<void> {
    setTrendLoading(true);
    const res = await filesystemService.agentStorageTrend();
    if (res.ok && res.data) setTrend(res.data);
    setTrendLoading(false);
  }

  async function recordNow(): Promise<void> {
    await filesystemService.agentRecordStorageSample();
    await refreshTrend();
  }

  const available = drives.filter((d) => d.available);
  const totalCapacity = available.reduce((a, d) => a + (d.capacity ?? 0), 0);
  const totalUsed = available.reduce((a, d) => a + (d.used ?? 0), 0);
  const totalPercent = totalCapacity > 0 ? totalUsed / totalCapacity : 0;

  return (
    <div className="panel dashboard-panel">
      <div className="panel-header">
        <span>Storage Health</span>
        <button className="icon-btn" title="Refresh storage trend" disabled={trendLoading} onClick={() => void refreshTrend()}>
          <RefreshIcon size={14} />
        </button>
      </div>
      <div className="panel-body">
        {available.length === 0 && <div className="empty-hint">No drives detected.</div>}
        {available.length > 0 && (
          <>
            <div className="stats">
              <div className="stat">
                <div className="stat-value">{formatBytes(totalUsed)}</div>
                <div className="stat-label">Used</div>
              </div>
              <div className="stat">
                <div className="stat-value">{formatBytes(totalCapacity)}</div>
                <div className="stat-label">Capacity</div>
              </div>
              <div className="stat">
                <div className="stat-value">{Math.round(totalPercent * 100)}%</div>
                <div className="stat-label">Used</div>
              </div>
            </div>

            <div className="drive-summary">
              {available.map((d) => {
                const pct = d.capacity && d.used !== undefined ? d.used / d.capacity : 0;
                return (
                  <button key={d.letter} className="drive-summary-row" onClick={() => explorerController.openDirectory(d.path)}>
                    <span className="drive-summary-icon"><DriveIcon size={16} /></span>
                    <span className="drive-summary-label">{d.label}</span>
                    <StorageBar percent={pct} size="sm" />
                    <span className={`drive-summary-pct${pct >= 0.92 ? ' danger' : pct >= 0.8 ? ' warn' : ''}`}>
                      {Math.round(pct * 100)}%
                    </span>
                    <span className="drive-summary-free muted small">{formatBytes(d.free ?? 0)} free</span>
                  </button>
                );
              })}
            </div>
          </>
        )}

        {/* Honest trend: real numbers only when enough history exists. */}
        <h4 className="dashboard-h4">Storage trend</h4>
        {trendLoading && <div className="muted small">Reading local history…</div>}
        {!trendLoading && trend && (
          <div className="trend-card">
            <div className="trend-row">
              <span className="k">Measurements</span>
              <span>{trend.samples}</span>
            </div>
            {trend.unavailableReason ? (
              <div className="trend-note muted">
                Prediction unavailable — {trend.unavailableReason}
                <button className="mini-btn" onClick={() => void recordNow()} title="Record a storage sample now">
                  Record sample
                </button>
              </div>
            ) : (
              <>
                <div className="trend-row">
                  <span className="k">Growth</span>
                  <span>
                    {trend.growthPerDay !== null && trend.growthPerDay > 0
                      ? `${formatBytes(trend.growthPerDay)}/day`
                      : 'Not growing (or decreasing)'}
                  </span>
                </div>
                <div className="trend-row">
                  <span className="k">Time to 5% free</span>
                  <span>
                    {trend.daysToLow === null ? '—' : trend.daysToLow <= 0 ? 'Now' : `≈ ${trend.daysToLow} days`}
                  </span>
                </div>
              </>
            )}
          </div>
        )}

        <h4 className="dashboard-h4">Quick actions</h4>
        <div className="quick-actions">
          <button className="btn secondary" onClick={() => setRoute('analytics')}>
            Analyze folder
          </button>
          <button className="btn secondary" onClick={() => setRoute('cleanup')}>
            Cleanup
          </button>
          <button className="btn secondary" onClick={() => setRoute('thispc')}>
            This PC
          </button>
          <button className="btn secondary" onClick={() => setRoute('settings')}>
            <SettingsIcon size={13} /> Settings
          </button>
        </div>

        <h4 className="dashboard-h4">Copilot</h4>
        <CopilotPanel />

        <h4 className="dashboard-h4">Favorites</h4>
        {favorites.length === 0 && <div className="empty-hint">No favorites yet. Right-click a folder to pin it.</div>}
        <div className="fav-list">
          {favorites.map((f) => (
            <div key={f} className="fav-row">
              <span className="fav-icon"><FolderIcon size={13} /></span>
              <button className="fav-path" title={f} onClick={() => void favoritesController.open(f)}>
                {f}
              </button>
              <span className="fav-actions">
                <button onClick={() => void favoritesController.open(f)}>Open</button>
              </span>
            </div>
          ))}
        </div>

        <div className="muted small-note">
          All storage numbers come from real drive measurements. Predictions only appear once at least two
          samples are recorded on this machine.
        </div>
      </div>
    </div>
  );
}
