import { create } from 'zustand';
import type { ClipboardOperation, FileEntry } from '../../shared/types';

interface ExplorerState {
  currentDir: string | null;
  entries: FileEntry[];
  loading: boolean;
  error: string | null;
  selectedPaths: string[];
  clipboardOperation: ClipboardOperation | null;
  clipboardPaths: string[];
  renamingPath: string | null;

  setDirectory(dir: string): void;
  setEntries(entries: FileEntry[]): void;
  setLoading(loading: boolean): void;
  setError(error: string | null): void;
  setSelection(paths: string[]): void;
  setClipboard(operation: ClipboardOperation, paths: string[]): void;
  clearClipboard(): void;
  setRenamingPath(path: string | null): void;
}

export const useExplorerStore = create<ExplorerState>()((set) => ({
  currentDir: null,
  entries: [],
  loading: false,
  error: null,
  selectedPaths: [],
  clipboardOperation: null,
  clipboardPaths: [],
  renamingPath: null,

  setDirectory: (dir) => set({ currentDir: dir, selectedPaths: [], renamingPath: null, error: null }),
  setEntries: (entries) => set({ entries }),
  setLoading: (loading) => set({ loading }),
  setError: (error) => set({ error }),
  setSelection: (selectedPaths) => set({ selectedPaths }),
  setClipboard: (operation, clipboardPaths) => set({ clipboardOperation: operation, clipboardPaths }),
  clearClipboard: () => set({ clipboardOperation: null, clipboardPaths: [] }),
  setRenamingPath: (renamingPath) => set({ renamingPath })
}));
