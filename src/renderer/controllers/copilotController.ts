import { useCopilotStore } from '../store/copilotStore';
import { filesystemService } from '../services/filesystemService';
import type {
  CopilotActionPlan,
  CopilotAutomationDraftInput,
  CopilotContext,
  CopilotInsightKind,
  CopilotResponse,
  CopilotSnapshot
} from '../../shared/copilotTypes';
import { agentController } from './agentController';

function apply(result: { ok: boolean; data?: CopilotSnapshot; error?: string }): CopilotSnapshot | null {
  const store = useCopilotStore.getState();
  if (result.ok && result.data) {
    store.setSnapshot(result.data);
    return result.data;
  }
  store.fail(result.error ?? 'Copilot is unavailable.');
  return null;
}

export const copilotController = {
  /** Full real-data refresh (OBSERVE → ANALYZE → IDENTIFY). */
  async refresh(): Promise<CopilotSnapshot | null> {
    const store = useCopilotStore.getState();
    store.setLoading(true);
    const res = await filesystemService.copilotRefresh();
    const snap = apply(res);
    store.setLoading(false);
    return snap;
  },

  async getState(): Promise<CopilotSnapshot | null> {
    return apply(await filesystemService.copilotGetState());
  },

  /** Build the review plan for an insight (read-only). */
  async review(insightId: string): Promise<CopilotActionPlan | null> {
    const res = await filesystemService.copilotReview(insightId);
    if (res.ok && res.data) {
      await this.getState();
      return res.data;
    }
    useCopilotStore.getState().fail(res.error ?? 'Could not build the plan.');
    return null;
  },

  /**
   * Resolve a contextual command ("Fix this", "Do it", "Show me the files",
   * "Why is this happening?", "Ignore this", "Don't show me this again").
   * Returns the resolved response; the caller decides the UI action.
   */
  async respond(text: string, context: CopilotContext): Promise<CopilotResponse | null> {
    const res = await filesystemService.copilotRespond({ text, context });
    if (!res.ok || !res.data) {
      useCopilotStore.getState().fail(res.error ?? 'Could not understand that.');
      return null;
    }
    useCopilotStore.getState().setSnapshot(res.data.snapshot);
    return res.data;
  },

  async dismiss(insightId: string): Promise<void> {
    apply(await filesystemService.copilotDismiss(insightId));
  },

  async ignoreKind(kind: CopilotInsightKind): Promise<void> {
    apply(await filesystemService.copilotIgnoreKind(kind));
  },

  async restoreKind(kind: CopilotInsightKind): Promise<void> {
    apply(await filesystemService.copilotRestoreKind(kind));
  },

  /** Approve: route the plan's exact request through the EXISTING Agent. */
  approvePlan(plan: CopilotActionPlan): void {
    if (plan.agentRequestText) {
      void agentController.submit(plan.agentRequestText);
    }
  },

  async createAutomation(draft: CopilotAutomationDraftInput): Promise<boolean> {
    const res = await filesystemService.copilotCreateAutomation(draft);
    if (!res.ok) {
      useCopilotStore.getState().fail(res.error ?? 'Could not create the automation.');
      return false;
    }
    return true;
  }
};
