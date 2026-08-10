import { useEffect } from 'react';
import { explorerController } from '../controllers/explorerController';
import { drivesController } from '../controllers/drivesController';
import { agentController } from '../controllers/agentController';
import { useExplorerStore } from '../store/explorerStore';
import { useDrivesStore } from '../store/drivesStore';
import { useNavigationStore, type RouteId } from '../store/navigationStore';
import { formatBytes } from '../../shared/agentTypes';
import { ExplorerView } from './ExplorerView';
import { PreviewPanel } from './PreviewPanel';
import { SearchView } from './SearchView';
import { FavoritesView } from './FavoritesView';
import { AnalyticsView } from './AnalyticsView';
import { CleanupView } from './CleanupView';
import { SettingsView } from './SettingsView';
import { DashboardView } from './DashboardView';

const NAV_ITEMS: { id: RouteId; label: string }[] = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'explorer', label: 'Explorer' },
  { id: 'favorites', label: 'Favorites' },
  { id: 'search', label: 'AI Search' },
  { id: 'analytics', label: 'Analytics' },
  { id: 'cleanup', label: 'Cleanup' },
  { id: 'settings', label: 'Settings' }
];

export function App(): React.JSX.Element {
  const route = useNavigationStore((s) => s.route);
  const setRoute = useNavigationStore((s) => s.setRoute);
  const activeTab = useExplorerStore((s) => s.tabs.find((t) => t.id === s.activeTabId));
  const clipboardPaths = useExplorerStore((s) => s.clipboardPaths);
  const drives = useDrivesStore((s) => s.drives);
  const drivesLoading = useDrivesStore((s) => s.loading);

  useEffect(() => {
    void explorerController.initialize();
    void drivesController.initialize();
    agentController.initialize();
  }, []);

  function openDrive(path: string): void {
    setRoute('explorer');
    void explorerController.openDirectory(path);
  }

  return (
    <div className="app-shell">
      <nav className="sidebar">
        <div className="sidebar-title">AFM-X</div>
        {NAV_ITEMS.map((item) => (
          <button
            key={item.id}
            className={`sidebar-item${route === item.id ? ' active' : ''}`}
            onClick={() => setRoute(item.id)}
          >
            {item.label}
          </button>
        ))}
        <div className="sidebar-section">Drives</div>
        {drivesLoading && <div className="sidebar-hint">Scanning…</div>}
        {!drivesLoading &&
          drives.map((d) => (
            <button
              key={d.letter}
              className={`sidebar-item drive-item${d.available ? '' : ' unavailable'}`}
              title={`${d.label}${d.available && d.free !== undefined ? ` · ${formatBytes(d.free)} free` : ''}`}
              onClick={() => d.available && openDrive(d.path)}
              disabled={!d.available}
            >
              <span className="drive-label">{d.label}</span>
              {d.available && d.free !== undefined && (
                <span className="drive-free">{formatBytes(d.free)} free</span>
              )}
              {!d.available && <span className="drive-free">unavailable</span>}
            </button>
          ))}
      </nav>

      <div className="main-area">
        {route === 'explorer' && (
          <div className="explorer-with-preview">
            <ExplorerView />
            <PreviewPanel />
          </div>
        )}
        {route === 'dashboard' && <DashboardView />}
        {route === 'favorites' && <FavoritesView />}
        {route === 'search' && <SearchView />}
        {route === 'analytics' && <AnalyticsView />}
        {route === 'cleanup' && <CleanupView />}
        {route === 'settings' && <SettingsView />}

        <div className="status-bar">
          {activeTab ? (
            <>
              <span className="status-dir" title={activeTab.currentDir}>
                {activeTab.currentDir}
              </span>
              {activeTab.selectedPaths.length > 0 && (
                <span> · {activeTab.selectedPaths.length} selected</span>
              )}
              {clipboardPaths.length > 0 && <span> · {clipboardPaths.length} in clipboard</span>}
              {activeTab.loading && <span> · Loading…</span>}
            </>
          ) : (
            <span>AFM-X</span>
          )}
        </div>
      </div>
    </div>
  );
}
