import { filesystemService } from '../services/filesystemService';
import { useAgentStore } from '../store/agentStore';
import { useExplorerStore } from '../store/explorerStore';
import { useDrivesStore } from '../store/drivesStore';
import { searchResultsController } from './searchResultsController';
import type {
  AgentContext,
  AgentRequest,
  AgentResponse,
  AgentSessionState
} from '../../shared/agentTypes';

/**
 * Controller consumed by the future agent panel / HUD. Keeps the renderer
 * layer thin — the actual orchestration happens in the main process through
 * the validated agent IPC channels.
 */
// Request id whose results were already surfaced mid-request (prevents
// re-presenting the same collection on every state push).
let presentedMidRequestId: string | null = null;

export const agentController = {
  /** Subscribe to the agent event stream + state snapshots from main. */
  initialize(): void {
    filesystemService.onAgentEvent((event) => {
      useAgentStore.getState().applyEvent(event);
    });
    filesystemService.onAgentState((state) => {
      useAgentStore.getState().applyState(state);
      this.presentBlockedResults(state);
    });
    void this.refreshState();
  },

  /**
   * Surface search results as soon as they exist, even while the orchestrator
   * is paused at `awaiting_confirmation` (eg a duplicate scan whose follow-up
   * delete plan needs approval). Per the product rules, scanning/grouping is
   * read-only and may be shown automatically — only the destructive follow-up
   * waits for confirmation.
   */
  presentBlockedResults(state: AgentSessionState): void {
    if (state.status !== 'awaiting_confirmation') return;
    if (!state.currentRequestId || presentedMidRequestId === state.currentRequestId) return;
    const plan = state.activePlan;
    if (!plan) return;
    const produced = plan.steps.filter((s) => s.status === 'completed' && s.result?.ok);
    if (produced.length === 0) return;
    presentedMidRequestId = state.currentRequestId;
    const response: AgentResponse = {
      requestId: state.currentRequestId,
      status: state.status,
      message: plan.summary,
      plan,
      results: [...state.recentToolResults]
    };
    searchResultsController.present(response, {
      id: state.currentRequestId,
      text: state.currentRequestText ?? '',
      context: {}
    });
  },

  async refreshState(): Promise<void> {
    const res = await filesystemService.agentGetState();
    if (res.ok && res.data) {
      useAgentStore.getState().applyState(res.data);
    }
  },

  /** Build the current session context (current dir, selection, drive). */
  buildContext(): AgentContext {
    const explorer = useExplorerStore.getState();
    const tab = explorer.tabs.find((t) => t.id === explorer.activeTabId);
    const drives = useDrivesStore.getState().drives;
    const driveMatch = drives.find(
      (d) => d.available && tab && tab.currentDir.toLowerCase().startsWith(d.path.toLowerCase())
    );
    const context: AgentContext = {};
    if (tab?.currentDir) context.currentDir = tab.currentDir;
    if (tab && tab.selectedPaths.length > 0) context.selectedFiles = [...tab.selectedPaths];
    if (driveMatch?.path) context.selectedDrive = driveMatch.path;
    return context;
  },

  async submit(text: string): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed) return;
    const store = useAgentStore.getState();
    if (store.busy) {
      store.setSubmitError('An agent request is already in progress.');
      return;
    }
    store.setBusy(true);
    store.setSubmitError(null);
    // Hide any previous results workspace while a new request runs so stale
    // results are never shown as if they were the answer to the new request.
    searchResultsController.clear();
    const request: AgentRequest = {
      id: `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      text: trimmed,
      context: this.buildContext()
    };
    try {
      const res = await filesystemService.agentRequest(request);
      if (!res.ok || !res.data) {
        store.setSubmitError(res.error ?? 'Agent request failed.');
      } else if (res.data.error) {
        store.setSubmitError(res.data.error.message);
      } else {
        // Surface real results as a virtual workspace (references only).
        searchResultsController.present(res.data, request);
      }
    } catch (err) {
      store.setSubmitError(err instanceof Error ? err.message : 'Agent request failed.');
    } finally {
      store.setBusy(false);
    }
  },

  async confirm(approved: boolean): Promise<void> {
    const pending = useAgentStore.getState().session.pendingConfirmation;
    if (!pending) return;
    const res = await filesystemService.agentConfirm(pending.id, approved);
    if (!res.ok) {
      useAgentStore.getState().setSubmitError(res.error ?? 'Could not submit confirmation.');
    }
  },

  async cancel(): Promise<void> {
    const res = await filesystemService.agentCancel();
    if (!res.ok) {
      useAgentStore.getState().setSubmitError(res.error ?? 'Could not cancel the agent request.');
    }
  }
};
