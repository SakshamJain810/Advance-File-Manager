import { filesystemService } from '../services/filesystemService';
import { useAgentStore } from '../store/agentStore';
import { useExplorerStore } from '../store/explorerStore';
import { useDrivesStore } from '../store/drivesStore';
import type { AgentContext, AgentRequest } from '../../shared/agentTypes';

/**
 * Controller consumed by the future agent panel / HUD. Keeps the renderer
 * layer thin — the actual orchestration happens in the main process through
 * the validated agent IPC channels.
 */
export const agentController = {
  /** Subscribe to the agent event stream + state snapshots from main. */
  initialize(): void {
    filesystemService.onAgentEvent((event) => {
      useAgentStore.getState().applyEvent(event);
    });
    filesystemService.onAgentState((state) => {
      useAgentStore.getState().applyState(state);
    });
    void this.refreshState();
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
    return {
      currentDir: tab?.currentDir,
      selectedFiles: tab && tab.selectedPaths.length > 0 ? [...tab.selectedPaths] : undefined,
      selectedDrive: driveMatch?.path
    };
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
