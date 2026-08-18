import { useEffect } from 'react';
import { explorerController } from '../controllers/explorerController';
import { drivesController } from '../controllers/drivesController';
import { agentController } from '../controllers/agentController';
import { systemMetricsController } from '../controllers/systemMetricsController';
import { vaultController } from '../controllers/vaultController';
import { aiProviderController } from '../controllers/aiProviderController';
import { oneDriveController } from '../controllers/oneDriveController';
import { useViewStore } from '../store/viewStore';
import { useNavigationStore } from '../store/navigationStore';
import { useToastStore } from '../store/toastStore';
import { useSearchResultsStore } from '../store/searchResultsStore';
import { useAgentStore } from '../store/agentStore';
import { useAutomationStore } from '../store/automationStore';
import { useActivityStore } from '../store/activityStore';
import { eventBus } from '../core/eventBus';
import type { AgentStatus } from '../../shared/agentTypes';
import { filesystemService } from '../services/filesystemService';
import { TopBar } from './components/TopBar';
import { Sidebar } from './components/Sidebar';
import { AgentPanel } from './components/AgentPanel';
import { BottomHud } from './components/BottomHud';
import { ThisPcView } from './components/ThisPcView';
import { RecycleBinView } from './RecycleBinView';
import { ToastViewport } from './components/ToastViewport';
import { ConfirmationModal } from './components/ConfirmationModal';
import { PropertiesModal } from './components/PropertiesModal';
import { PasteConflictModal } from './components/PasteConflictModal';
import { ShareSendToModal } from './components/ShareSendToModal';
import { AgentResultsView } from './components/AgentResultsView';
import { ExplorerView } from './ExplorerView';
import { SearchView } from './SearchView';
import { FavoritesView } from './FavoritesView';
import { AnalyticsView } from './AnalyticsView';
import { CleanupView } from './CleanupView';
import { MemoryView } from './MemoryView';
import { AutomationView } from './AutomationView';
import { StorageView } from './StorageView';
import { SettingsView } from './SettingsView';
import { VaultView } from './VaultView';
import { LockModal } from './components/LockModal';
import { UnlockModal } from './components/UnlockModal';
import { VaultPasswordModal } from './components/VaultPasswordModal';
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
    systemMetricsController.initialize();
    // Real vault state at startup: the Lock/Unlock dialogs and the Vault view
    // key their flows off initialized/authenticated — never a stale null.
    void vaultController.refresh();
    // Real AI provider state at startup: the sidebar Vision status must reflect
    // the actual configured provider/model capability, not a hardcoded label.
    void aiProviderController.refresh();
    // Real OneDrive root discovery for the sidebar (empty when not configured).
    void oneDriveController.initialize();
    void filesystemService.getHomeDirectory().then((res) => {
      if (res.ok && res.data) useViewStore.getState().setHomeDir(res.data);
    });
    // Local storage history: one sample per app session (privacy-safe, never uploaded).
    void filesystemService.agentRecordStorageSample();

    // -------------------------------------------------------------------
    // Recent Activities — session log of REAL events (file ops, agent runs,
    // searches, automations). Entries are only ever created from real events;
    // an empty log shows an honest empty state. No file contents are stored.
    // -------------------------------------------------------------------
    const record = useActivityStore.getState().record;
    const offActDeleted = eventBus.on('FilesDeleted', ({ paths }) => {
      record({ kind: 'files', label: `Deleted ${paths.length} item${paths.length === 1 ? '' : 's'}`, tone: 'success' });
    });
    const offActMoved = eventBus.on('FilesMoved', ({ paths, destinationDir }) => {
      record({ kind: 'files', label: `Moved ${paths.length} item${paths.length === 1 ? '' : 's'}`, detail: destinationDir, tone: 'success' });
    });
    const offActCopied = eventBus.on('FilesCopied', ({ paths, destinationDir }) => {
      record({ kind: 'files', label: `Copied ${paths.length} item${paths.length === 1 ? '' : 's'}`, detail: destinationDir, tone: 'success' });
    });
    const offActDuplicated = eventBus.on('FilesDuplicated', ({ created }) => {
      record({ kind: 'files', label: `Duplicated ${created.length} item${created.length === 1 ? '' : 's'}`, tone: 'success' });
    });
    const offActRenamed = eventBus.on('FileRenamed', ({ newPath }) => {
      record({ kind: 'files', label: 'Renamed item', detail: newPath.split(/[\\/]/).pop(), tone: 'normal' });
    });

    // Agent runs — one start + one outcome entry per request (status transitions
    // fire exactly once, so this never duplicates an entry).
    const AGENT_WORKING = new Set<AgentStatus>(['thinking', 'planning', 'awaiting_confirmation', 'executing', 'verifying']);
    let prevAgentStatus: AgentStatus = useAgentStore.getState().session.status;
    let agentStartedId: string | null = null;
    const offAgent = useAgentStore.subscribe((state) => {
      const status = state.session.status;
      if (status === prevAgentStatus) return;
      const id = state.session.currentRequestId;
      const text = state.session.currentRequestText;
      if (id && text) {
        if (AGENT_WORKING.has(status)) {
          if (agentStartedId !== id) {
            record({ kind: 'agent', label: 'Agent task', detail: text, tone: 'ai' });
            agentStartedId = id;
          }
        } else if (status === 'completed' || status === 'failed' || status === 'cancelled') {
          record({
            kind: 'agent',
            label: status === 'completed' ? 'Agent completed' : status === 'failed' ? 'Agent failed' : 'Agent cancelled',
            detail: text,
            tone: status === 'completed' ? 'success' : status === 'failed' ? 'error' : 'normal'
          });
        }
      }
      prevAgentStatus = status;
    });

    // Search completions — a real result collection arrived.
    const offSearch = useSearchResultsStore.subscribe((state, prev) => {
      if (state.collection && state.collection !== prev.collection) {
        record({
          kind: 'search',
          label: `Search completed · ${state.collection.count} result${state.collection.count === 1 ? '' : 's'}`,
          detail: state.collection.title,
          tone: 'ai'
        });
      }
    });

    // Automation runs — real run results recorded by the automation engine.
    const offAutomation = useAutomationStore.subscribe((state, prev) => {
      if (state.lastResults.length > prev.lastResults.length) {
        const r = state.lastResults[0];
        if (r) {
          record({
            kind: 'automation',
            label: r.status === 'ok' ? `Automation ran · ${r.taskName}` : `Automation failed · ${r.taskName}`,
            detail: r.summary,
            tone: r.status === 'ok' ? 'success' : 'error'
          });
        }
      }
    });

    // Surface filesystem errors as toasts (never silently swallowed).
    const offOpFailed = eventBus.on('OperationFailed', ({ operation, error }) => {
      pushToast('error', `${operation} failed`, error);
      record({ kind: 'files', label: `${operation} failed`, detail: error, tone: 'error' });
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
      offActDeleted();
      offActMoved();
      offActCopied();
      offActDuplicated();
      offActRenamed();
      offAgent();
      offSearch();
      offAutomation();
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
          {route === 'recyclebin' && <RecycleBinView />}
          {route === 'dashboard' && <DashboardView />}
          {route === 'favorites' && <FavoritesView />}
          {route === 'search' && <SearchView />}
          {route === 'analytics' && <AnalyticsView />}
          {route === 'cleanup' && <CleanupView />}
          {route === 'memory' && <MemoryView />}
          {route === 'automation' && <AutomationView />}
          {route === 'storage' && <StorageView />}
          {route === 'vault' && <VaultView />}
          {route === 'settings' && <SettingsView />}
        </div>
        <AgentPanel />
      </div>
      <BottomHud />
      <ConfirmationModal />
      <PropertiesModal />
      <PasteConflictModal />
      <ShareSendToModal />
      <LockModal />
      <UnlockModal />
      <VaultPasswordModal />
      <ToastViewport />
    </div>
  );
}
