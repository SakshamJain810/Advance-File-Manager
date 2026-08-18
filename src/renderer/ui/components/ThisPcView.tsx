import { useEffect, useState } from 'react';
import { useDrivesStore } from '../../store/drivesStore';
import { drivesController } from '../../controllers/drivesController';
import { explorerController } from '../../controllers/explorerController';
import { useNavigationStore } from '../../store/navigationStore';
import { filesystemService } from '../../services/filesystemService';
import { formatBytes } from '../../../shared/agentTypes';
import type { NetworkLocation } from '../../../shared/types';
import { StorageBar } from './StorageBar';
import { DriveIcon, RefreshIcon, FolderIcon, NetworkIcon } from './icons';
import { EmptyState } from './EmptyState';

export function ThisPcView(): React.JSX.Element {
  const drives = useDrivesStore((s) => s.drives);
  const loading = useDrivesStore((s) => s.loading);
  const error = useDrivesStore((s) => s.error);
  const setRoute = useNavigationStore((s) => s.setRoute);

  // Real network discovery (P3): honest empty state when nothing is available.
  const [network, setNetwork] = useState<NetworkLocation[] | null>(null);
  const [networkLoading, setNetworkLoading] = useState(false);

  function refreshNetwork(): void {
    setNetworkLoading(true);
    void filesystemService.discoverNetwork().then((res) => {
      setNetwork(res.ok && res.data ? res.data : []);
      setNetworkLoading(false);
    });
  }

  useEffect(() => {
    refreshNetwork();
  }, []);

  const available = drives.filter((d) => d.available);
  const unavailable = drives.filter((d) => !d.available);
  const totalCapacity = available.reduce((a, d) => a + (d.capacity ?? 0), 0);
  const totalUsed = available.reduce((a, d) => a + (d.used ?? 0), 0);
  const totalPercent = totalCapacity > 0 ? totalUsed / totalCapacity : 0;

  function openDrive(path: string): void {
    setRoute('explorer');
    void explorerController.openDirectory(path);
  }

  return (
    <div className="panel thispc-panel">
      <div className="panel-header">
        <span>This PC</span>
        <button className="icon-btn" title="Rescan drives" disabled={loading} onClick={() => void drivesController.refresh()}>
          <RefreshIcon size={14} />
        </button>
      </div>
      <div className="panel-body">
        {error && <div className="banner error">{error}</div>}
        {loading && drives.length === 0 && <EmptyState icon={<DriveIcon size={28} />} title="Scanning drives…" />}
        {!loading && available.length === 0 && !error && (
          <EmptyState
            icon={<DriveIcon size={28} />}
            title="No drives detected"
            hint="Plug in a storage device or rescan to discover drives."
            action={
              <button className="btn secondary" onClick={() => void drivesController.refresh()}>
                Rescan
              </button>
            }
          />
        )}
        {available.length > 1 && (
          <div className="thispc-total">
            <span className="thispc-total-label">All drives</span>
            <span className="thispc-total-values">
              {formatBytes(totalUsed)} of {formatBytes(totalCapacity)}
            </span>
            <StorageBar percent={totalPercent} size="md" label={`${Math.round(totalPercent * 100)}%`} showLabel />
          </div>
        )}
        <div className="drive-grid">
          {available.map((d) => {
            const used = d.used ?? 0;
            const capacity = d.capacity ?? 0;
            const percent = capacity > 0 ? used / capacity : 0;
            return (
              <button key={d.letter} className="drive-card" onClick={() => openDrive(d.path)}>
                <div className="drive-card-head">
                  <span className="drive-card-icon"><DriveIcon size={22} /></span>
                  <span className="drive-card-letter">{d.label}</span>
                </div>
                <div className="drive-card-meta">
                  <div>
                    <span className="k">Used:</span> {formatBytes(used)}
                  </div>
                  <div>
                    <span className="k">Free:</span> {formatBytes(d.free ?? 0)}
                  </div>
                  <div>
                    <span className="k">Capacity:</span> {formatBytes(capacity)}
                  </div>
                </div>
                <StorageBar percent={percent} size="lg" label={`${Math.round(percent * 100)}% used`} showLabel />
                <div className="drive-card-open">
                  <FolderIcon size={12} /> Open drive
                </div>
              </button>
            );
          })}
        </div>
        {unavailable.length > 0 && (
          <div className="unavailable-drives">
            <div className="muted small">Unavailable drive slots</div>
            <div className="unavailable-row">
              {unavailable.map((d) => (
                <span key={d.letter} className="unavailable-chip" title={`${d.label} is not currently available`}>
                  {d.label}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Network locations — real discovery only. */}
        <div className="thispc-section">
          <div className="thispc-section-head">
            <span className="thispc-section-title">
              <NetworkIcon size={14} /> Network
            </span>
            <button className="icon-btn" title="Rescan network" disabled={networkLoading} onClick={refreshNetwork}>
              <RefreshIcon size={13} />
            </button>
          </div>
          {networkLoading && network === null && <div className="muted small">Scanning network…</div>}
          {!networkLoading && network !== null && network.length === 0 && (
            <div className="muted small">No network locations are currently available.</div>
          )}
          {network !== null && network.length > 0 && (
            <div className="network-grid">
              {network.map((n) => (
                <button
                  key={n.path || n.name}
                  className="network-card"
                  title={n.path || n.name}
                  onClick={() => {
                    setRoute('explorer');
                    void explorerController.openDirectory(n.path || `\\\\${n.name}`);
                  }}
                >
                  <span className="network-card-icon"><NetworkIcon size={18} /></span>
                  <span className="network-card-name">{n.name}</span>
                  <span className="muted small network-card-path">{n.path || `\\\\${n.name}`}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
