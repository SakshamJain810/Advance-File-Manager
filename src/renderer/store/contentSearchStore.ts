import { create } from 'zustand';
import type { ContentIndexStats, ContentMatch } from '../../shared/types';

interface ContentSearchState {
  query: string;
  rootDir: string;
  indexStats: ContentIndexStats | null;
  matches: ContentMatch[];
  totalFound: number;
  truncated: boolean;
  loading: boolean;
  building: boolean;
  error: string | null;
  searched: boolean;
  setQuery(q: string): void;
  setRootDir(d: string): void;
  setIndexStats(s: ContentIndexStats | null): void;
  setBuilding(b: boolean): void;
  begin(): string;
  complete(id: string, matches: ContentMatch[], totalFound: number, truncated: boolean): void;
  fail(id: string, error: string): void;
  reset(): void;
}

export const useContentSearchStore = create<ContentSearchState>()((set) => ({
  query: '',
  rootDir: '',
  indexStats: null,
  matches: [],
  totalFound: 0,
  truncated: false,
  loading: false,
  building: false,
  error: null,
  searched: false,
  setQuery: (query) => set({ query }),
  setRootDir: (rootDir) => set({ rootDir }),
  setIndexStats: (indexStats) => set({ indexStats }),
  setBuilding: (building) => set({ building }),
  begin: () => {
    set({ loading: true, error: null, searched: false });
    return Date.now().toString(36);
  },
  complete: (id, matches, totalFound, truncated) =>
    set((s) => (s.loading ? { loading: false, matches, totalFound, truncated, searched: true, error: null } : {})),
  fail: (id, error) => set({ loading: false, error, matches: [], searched: false }),
  reset: () =>
    set({ query: '', matches: [], totalFound: 0, truncated: false, loading: false, error: null, searched: false })
}));
