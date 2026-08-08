import { create } from 'zustand';
import type { FileEntry } from '../../shared/types';

interface SearchState {
  rootDir: string;
  query: string;
  ext: string;
  includeFiles: boolean;
  includeDirs: boolean;
  results: FileEntry[];
  totalFound: number;
  truncated: boolean;
  loading: boolean;
  error: string | null;
  searched: boolean;
  requestId: number;

  setQuery(q: string): void;
  setRootDir(d: string): void;
  setExt(e: string): void;
  setIncludeFiles(v: boolean): void;
  setIncludeDirs(v: boolean): void;
  beginRequest(): number;
  complete(requestId: number, results: FileEntry[], totalFound: number, truncated: boolean): void;
  fail(requestId: number, error: string): void;
  clear(): void;
}

export const useSearchStore = create<SearchState>()((set, get) => ({
  rootDir: '',
  query: '',
  ext: '',
  includeFiles: true,
  includeDirs: false,
  results: [],
  totalFound: 0,
  truncated: false,
  loading: false,
  error: null,
  searched: false,
  requestId: 0,

  setQuery: (query) => set({ query }),
  setRootDir: (rootDir) => set({ rootDir }),
  setExt: (ext) => set({ ext }),
  setIncludeFiles: (includeFiles) => set({ includeFiles }),
  setIncludeDirs: (includeDirs) => set({ includeDirs }),

  beginRequest: () => {
    const id = get().requestId + 1;
    set({ requestId: id, loading: true, error: null, searched: true });
    return id;
  },

  complete: (requestId, results, totalFound, truncated) => {
    if (get().requestId !== requestId) return;
    set({ results, totalFound, truncated, loading: false, error: null });
  },

  fail: (requestId, error) => {
    if (get().requestId !== requestId) return;
    set({ results: [], totalFound: 0, truncated: false, loading: false, error });
  },

  clear: () =>
    set({
      results: [],
      totalFound: 0,
      truncated: false,
      loading: false,
      error: null,
      searched: false,
      requestId: 0
    })
}));
