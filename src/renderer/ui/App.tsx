import { useEffect } from 'react';
import { explorerController } from '../controllers/explorerController';
import { useExplorerStore } from '../store/explorerStore';
import { useNavigationStore, type RouteId } from '../store/navigationStore';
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

  useEffect(() => {
    void explorerController.initialize();
  }, []);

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
