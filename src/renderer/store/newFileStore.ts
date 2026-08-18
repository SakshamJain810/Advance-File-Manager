import { create } from 'zustand';

interface NewFileState {
  /** Directory the new file will be created in (null = modal closed). */
  dir: string | null;
  /** Suggested starting filename (e.g. "New File.txt"), pre-selected. */
  suggestedName: string;
  open(dir: string): void;
  close(): void;
}

export const useNewFileStore = create<NewFileState>()((set) => ({
  dir: null,
  suggestedName: 'New File.txt',
  open: (dir) => set({ dir, suggestedName: 'New File.txt' }),
  close: () => set({ dir: null })
}));
