import { create } from 'zustand';
import type { ConflictStrategy, PasteConflict } from '../../shared/types';

interface PasteConflictState {
  operation: 'copy' | 'cut';
  conflicts: PasteConflict[];
  noops: string[];
  destDir: string;
  sources: string[];
  /** Non-null once the user chose a strategy. */
  strategy: ConflictStrategy | null;

  request(opts: {
    operation: 'copy' | 'cut';
    conflicts: PasteConflict[];
    noops: string[];
    destDir: string;
    sources: string[];
  }): void;
  resolve(strategy: ConflictStrategy): void;
  clear(): void;
}

export const usePasteConflictStore = create<PasteConflictState>()((set) => ({
  operation: 'copy',
  conflicts: [],
  noops: [],
  destDir: '',
  sources: [],
  strategy: null,

  request: (opts) => set({ ...opts, strategy: null }),
  resolve: (strategy) => set({ strategy }),
  clear: () => set({ conflicts: [], noops: [], destDir: '', sources: [], operation: 'copy', strategy: null })
}));
