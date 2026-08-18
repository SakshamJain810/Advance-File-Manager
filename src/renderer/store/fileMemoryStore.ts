import { create } from 'zustand';
import type { FileMemoryEntry } from '../../shared/memoryTypes';

interface FileMemoryState {
  entries: FileMemoryEntry[];
  loaded: boolean;
  loading: boolean;
  error: string | null;
  setEntries(entries: FileMemoryEntry[]): void;
  setLoaded(loaded: boolean): void;
  setLoading(loading: boolean): void;
  fail(error: string): void;
}

export const useFileMemoryStore = create<FileMemoryState>()((set) => ({
  entries: [],
  loaded: false,
  loading: false,
  error: null,
  setEntries: (entries) => set({ entries, loaded: true }),
  setLoaded: (loaded) => set({ loaded }),
  setLoading: (loading) => set({ loading }),
  fail: (error) => set({ error })
}));
