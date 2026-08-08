import { create } from 'zustand';
import type { PreviewData } from '../../shared/types';

interface PreviewState {
  preview: PreviewData | null;
  loading: boolean;
  error: string | null;
  /** Monotonic token to ignore stale async loads. */
  requestId: number;

  beginRequest(): number;
  complete(requestId: number, preview: PreviewData): void;
  fail(requestId: number, error: string): void;
  clear(): void;
}

export const usePreviewStore = create<PreviewState>()((set, get) => ({
  preview: null,
  loading: false,
  error: null,
  requestId: 0,

  beginRequest: () => {
    const id = get().requestId + 1;
    set({ requestId: id, loading: true, error: null });
    return id;
  },

  complete: (requestId, preview) => {
    if (get().requestId !== requestId) return;
    set({ preview, loading: false, error: null });
  },

  fail: (requestId, error) => {
    if (get().requestId !== requestId) return;
    set({ preview: null, loading: false, error });
  },

  clear: () => set({ preview: null, loading: false, error: null })
}));
