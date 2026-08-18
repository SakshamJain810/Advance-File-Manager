import { create } from 'zustand';
import type { AutomationRunResult, AutomationTask } from '../../shared/types';

interface AutomationState {
  tasks: AutomationTask[];
  loaded: boolean;
  loading: boolean;
  error: string | null;
  runningId: string | null;
  lastResults: AutomationRunResult[];
  setTasks(tasks: AutomationTask[]): void;
  setLoading(b: boolean): void;
  setRunningId(id: string | null): void;
  setError(error: string | null): void;
  recordResult(result: AutomationRunResult): void;
}

export const useAutomationStore = create<AutomationState>()((set) => ({
  tasks: [],
  loaded: false,
  loading: false,
  error: null,
  runningId: null,
  lastResults: [],
  setTasks: (tasks) => set({ tasks, loaded: true }),
  setLoading: (loading) => set({ loading }),
  setRunningId: (runningId) => set({ runningId }),
  setError: (error) => set({ error }),
  recordResult: (result) =>
    set((s) => ({ lastResults: [result, ...s.lastResults].slice(0, 20) }))
}));
