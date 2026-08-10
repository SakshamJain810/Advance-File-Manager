import { useEffect } from 'react';
import { explorerController } from '../controllers/explorerController';
import { drivesController } from '../controllers/drivesController';
import { agentController } from '../controllers/agentController';
import { useViewStore } from '../store/viewStore';
import { useNavigationStore } from '../store/navigationStore';
import { useToastStore } from '../store/toastStore';
import { useSearchResultsStore } from '../store/searchResultsStore';
import { eventBus } from '../core/eventBus';
import { filesystemService } from '../services/filesystemService';
import { TopBar } from './components/TopBar';
import { Sidebar } from './components/Sidebar';
import { AgentPanel } from './components/AgentPanel';
import { BottomHud } from './components/BottomHud';
import { ThisPcView } from './components/ThisPcView';
import { ToastViewport } from './components/ToastViewport';
import { ConfirmationModal } from './components/ConfirmationModal';
import { AgentResultsView } from './components/AgentResultsView';
import { ExplorerView } from './ExplorerView';
import { SearchView } from './SearchView';
import { FavoritesView } from './FavoritesView';
import { AnalyticsView } from './AnalyticsView';
import { CleanupView } from './CleanupView';
import { SettingsView } from './SettingsView';
import { DashboardView } from './DashboardView';

export function App(): React.JSX.Element {
  const route = useNavigationStore((s) => s.route);
  const sidebarCollapsed = useViewStore((s) => s.sidebarCollapsed);
  const pushToast = useToastStore((s) => s.push);
  const resultsShowing = useSearchResultsStore((s) => s.isShowing && s.collection !== null);

  useEffect(() => {
    void explorerController.initialize();
    void drivesController.initialize();
    agentController.initialize();
    void filesystemService.getHomeDirectory().then((res) => {
      if (res.ok && res.data) useViewStore.getState().setHomeDir(res.data);
    });

    // Surface filesystem errors as toasts (never silently swallowed).
    const offOpFailed = eventBus.on('OperationFailed', ({ operation, error }) => {
      pushToast('error', `${operation} failed`, error);
    });
    const offDeleted = eventBus.on('FilesDeleted', ({ paths }) => {
      pushToast('success', `Deleted ${paths.length} item${paths.length === 1 ? '' : 's'}`, undefined, 2600);
    });
    const offMoved = eventBus.on('FilesMoved', ({ paths, destinationDir }) => {
      pushToast('success', `Moved ${paths.length} item${paths.length === 1 ? '' : 's'}`, destinationDir, 2600);
    });
    const offCopied = eventBus.on('FilesCopied', ({ paths, destinationDir }) => {
      pushToast('success', `Copied ${paths.length} item${paths.length === 1 ? '' : 's'}`, destinationDir, 2600);
    });
    const offRenamed = eventBus.on('FileRenamed', ({ oldPath, newPath }) => {
      pushToast('info', 'Renamed', `${oldPath} → ${newPath}`, 2600);
    });
    return () => {
      offOpFailed();
      offDeleted();
      offMoved();
      offCopied();
      offRenamed();
    };
  }, [pushToast]);

  return (
    <div className="app-shell">
      <TopBar />
      <div className="app-body">
        <Sidebar collapsed={sidebarCollapsed} />
        <div className="main-area">
          {route === 'explorer' && (resultsShowing ? <AgentResultsView /> : <ExplorerView />)}
          {route === 'thispc' && <ThisPcView />}
          {route === 'dashboard' && <DashboardView />}
          {route === 'favorites' && <FavoritesView />}
          {route === 'search' && <SearchView />}
          {route === 'analytics' && <AnalyticsView />}
          {route === 'cleanup' && <CleanupView />}
          {route === 'settings' && <SettingsView />}
        </div>
        <AgentPanel />
      </div>
      <BottomHud />
      <ConfirmationModal />
      <ToastViewport />
    </div>
  );
}
