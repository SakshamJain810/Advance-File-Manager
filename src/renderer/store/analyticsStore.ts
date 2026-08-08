import { create } from 'zustand';
import type { AnalyticsResult, CleanupResult } from '../../shared/types';

interface AnalyticsState {
  analytics: AnalyticsResult | null;
  cleanup: CleanupResult | null;
  loadingAnalytics: boolean;
  loadingCleanup: boolean;
  errorAnalytics: string | null;
  errorCleanup: string | null;
  requestId: number;

  beginAnalytics(): number;
  completeAnalytics(id: number, a: AnalyticsResult): void;
  failAnalytics(id: number, error: string): void;
  beginCleanup(): number;
  completeCleanup(id: number, c: CleanupResult): void;
  failCleanup(id: number, error: string): void;
  clearAll(): void;
}

export const useAnalyticsStore = create<AnalyticsState>()((set, get) => ({
  analytics: null,
  cleanup: null,
  loadingAnalytics: false,
  loadingCleanup: false,
  errorAnalytics: null,
  errorCleanup: null,
  requestId: 0,

  beginAnalytics: () => {
    const id = get().requestId + 1;
    set({ requestId: id, loadingAnalytics: true, errorAnalytics: null });
    return id;
  },
  completeAnalytics: (id, analytics) => {
    if (get().requestId !== id) return;
    set({ analytics, loadingAnalytics: false });
  },
  failAnalytics: (id, errorAnalytics) => {
    if (get().requestId !== id) return;
    set({ analytics: null, loadingAnalytics: false, errorAnalytics });
  },
  beginCleanup: () => {
    const id = get().requestId + 1;
    set({ requestId: id, loadingCleanup: true, errorCleanup: null });
    return id;
  },
  completeCleanup: (id, cleanup) => {
    if (get().requestId !== id) return;
    set({ cleanup, loadingCleanup: false });
  },
  failCleanup: (id, errorCleanup) => {
    if (get().requestId !== id) return;
    set({ cleanup: null, loadingCleanup: false, errorCleanup });
  },
  clearAll: () =>
    set({
      analytics: null,
      cleanup: null,
      loadingAnalytics: false,
      loadingCleanup: false,
      errorAnalytics: null,
      errorCleanup: null
    })
}));
