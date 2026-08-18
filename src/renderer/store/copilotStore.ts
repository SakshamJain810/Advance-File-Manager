import { create } from 'zustand';
import type { CopilotSnapshot } from '../../shared/copilotTypes';

interface CopilotState {
  snapshot: CopilotSnapshot | null;
  loading: boolean;
  error: string | null;
  setSnapshot(snapshot: CopilotSnapshot): void;
  setLoading(loading: boolean): void;
  fail(error: string): void;
}

export const useCopilotStore = create<CopilotState>()((set) => ({
  snapshot: null,
  loading: false,
  error: null,
  setSnapshot: (snapshot) => set({ snapshot, error: null }),
  setLoading: (loading) => set({ loading }),
  fail: (error) => set({ error })
}));
