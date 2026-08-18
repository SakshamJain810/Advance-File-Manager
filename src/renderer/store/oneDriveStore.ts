import { create } from 'zustand';
import type { OneDriveRoot } from '../../shared/types';

interface OneDriveState {
  /** Real discovered OneDrive root(s) — empty when none are configured. */
  roots: OneDriveRoot[];
  loading: boolean;
  loaded: boolean;
  error: string | null;

  setRoots(roots: OneDriveRoot[]): void;
  setLoading(loading: boolean): void;
  setError(error: string | null): void;
}

export const useOneDriveStore = create<OneDriveState>()((set) => ({
  roots: [],
  loading: false,
  loaded: false,
  error: null,

  setRoots: (roots) => set({ roots, loaded: true, error: null }),
  setLoading: (loading) => set({ loading }),
  setError: (error) => set({ error })
}));
