import { filesystemService } from '../services/filesystemService';
import { useAgentStore } from '../store/agentStore';
import { useExplorerStore } from '../store/explorerStore';
import { useDrivesStore } from '../store/drivesStore';
import { useAgentMemoryStore } from '../store/agentMemoryStore';
import { useSearchResultsStore } from '../store/searchResultsStore';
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

/** Scope label of the most recent request, used for follow-up memory. */
function lastScopeLabel(): string | null {
  const collection = useSearchResultsStore.getState().collection;
  return collection?.scope ?? null;
}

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
    useAgentMemoryStore.getState().load();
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
    // "Cancel." / "Stop." — cancels the pending plan / running request without
    // submitting a new search. No filesystem change is ever made by cancel.
    if (/^(cancel|stop|abort|never mind|nevermind)[.!]?\s*$/i.test(trimmed)) {
      await this.cancel();
      return;
    }
    const store = useAgentStore.getState();
    if (store.busy) {
      store.setSubmitError('An agent request is already in progress.');
      return;
    }
    store.setBusy(true);
    store.setSubmitError(null);
    // Result-set context: capture the previous request's real result entries
    // BEFORE the workspace is cleared, so follow-ups ("Move those to
    // D:\\Archive", "Open the largest one") act on them without rescanning.
    // References only — never copies or moves.
    const context = this.buildContext();
    const results = useSearchResultsStore.getState().collection;
    if (results && results.entries.length > 0) {
      context.previousResults = results.entries.map((e) => ({
        path: e.path,
        name: e.name,
        kind: e.kind,
        size: e.size,
        modified: e.modified
      }));
    }
    // Hide any previous results workspace while a new request runs so stale
    // results are never shown as if they were the answer to the new request.
    searchResultsController.clear();
    // Follow-up memory: let the main-process planner inherit criteria from the
    // previous request ("Only on D drive", "Only above 500 MB").
    const memory = useAgentMemoryStore.getState();
    const previous = memory.recentRequests[0];
    if (previous) {
      context.previousRequestText = previous.text;
      if (previous.scopeLabel) context.previousScopeLabel = previous.scopeLabel;
    }
    const request: AgentRequest = {
      id: `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      text: trimmed,
      context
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
        // Remember this request for follow-ups (never file contents).
        useAgentMemoryStore.getState().recordRequest(trimmed, lastScopeLabel());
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
    } else if (approved) {
      // Remember approved workflow labels (local, safe, never file contents).
      for (const s of pending.steps) {
        useAgentMemoryStore.getState().recordApprovedWorkflow(s.label);
      }
    }
  },

  async cancel(): Promise<void> {
    const res = await filesystemService.agentCancel();
    if (!res.ok) {
      useAgentStore.getState().setSubmitError(res.error ?? 'Could not cancel the agent request.');
    }
  }
};
