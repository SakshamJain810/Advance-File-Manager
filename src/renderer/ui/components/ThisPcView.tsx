import { useDrivesStore } from '../../store/drivesStore';
import { drivesController } from '../../controllers/drivesController';
import { explorerController } from '../../controllers/explorerController';
import { useNavigationStore } from '../../store/navigationStore';
import { formatBytes } from '../../../shared/agentTypes';
import { StorageBar } from './StorageBar';
import { DriveIcon, RefreshIcon, FolderIcon } from './icons';
import { EmptyState } from './EmptyState';

export function ThisPcView(): React.JSX.Element {
  const drives = useDrivesStore((s) => s.drives);
  const loading = useDrivesStore((s) => s.loading);
  const error = useDrivesStore((s) => s.error);
  const setRoute = useNavigationStore((s) => s.setRoute);

  const available = drives.filter((d) => d.available);
  const unavailable = drives.filter((d) => !d.available);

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
                <StorageBar percent={percent} size="lg" />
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
      </div>
    </div>
  );
}
