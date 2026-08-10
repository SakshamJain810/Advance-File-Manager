import { create } from 'zustand';
import type { DriveInfo } from '../../shared/agentTypes';

interface DrivesState {
  drives: DriveInfo[];
  loading: boolean;
  loaded: boolean;
  error: string | null;

  setDrives(drives: DriveInfo[]): void;
  setLoading(loading: boolean): void;
  setError(error: string | null): void;
}

export const useDrivesStore = create<DrivesState>()((set) => ({
  drives: [],
  loading: false,
  loaded: false,
  error: null,

  setDrives: (drives) => set({ drives, loaded: true, error: null }),
  setLoading: (loading) => set({ loading }),
  setError: (error) => set({ error })
}));
