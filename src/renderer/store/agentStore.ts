import { create } from 'zustand';
import type {
  AgentEvent,
  AgentSessionState,
  AgentStatus,
  ConfirmationRequest
} from '../../shared/agentTypes';

const IDLE_STATE: AgentSessionState = {
  status: 'idle',
  currentRequestId: null,
  currentRequestText: null,
  activePlan: null,
  activeTool: null,
  recentEvents: [],
  recentToolResults: [],
  pendingConfirmation: null,
  errors: [],
  completedActions: [],
  updatedAt: 0
};

interface AgentState {
  session: AgentSessionState;
  /** True while a request is in flight (renderer-side flag). */
  busy: boolean;
  /** Last error surfaced by the controller (e.g. busy, IPC failure). */
  submitError: string | null;

  applyEvent(event: AgentEvent): void;
  applyState(state: AgentSessionState): void;
  setBusy(busy: boolean): void;
  setSubmitError(error: string | null): void;
  reset(): void;
}

export const useAgentStore = create<AgentState>()((set, get) => ({
  session: IDLE_STATE,
  busy: false,
  submitError: null,

  applyEvent: (event) => {
    const s = get().session;
    const recentEvents = [...s.recentEvents, event].slice(-60);
    set({
      session: {
        ...s,
        recentEvents,
        status: event.status ?? s.status,
        activeTool: event.tool ?? s.activeTool,
        updatedAt: Date.now()
      }
    });
  },

  applyState: (state) => set({ session: { ...state, recentEvents: state.recentEvents.slice(-60) } }),

  setBusy: (busy) => set({ busy }),
  setSubmitError: (submitError) => set({ submitError }),
  reset: () => set({ session: IDLE_STATE, busy: false, submitError: null })
}));

// ---------- Selectors for the future UI ----------
export function useAgentStatus(): AgentStatus {
  return useAgentStore((s) => s.session.status);
}

export function usePendingConfirmation(): ConfirmationRequest | null {
  return useAgentStore((s) => s.session.pendingConfirmation);
}
