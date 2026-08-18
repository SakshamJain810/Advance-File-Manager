import { create } from 'zustand';
import type { FileEntry, SearchResult } from '../../shared/types';

interface SearchState {
  rootDir: string;
  query: string;
  ext: string;
  /** Minimum file size in bytes (conventional filter). */
  minSize: number | null;
  /** Maximum file size in bytes (conventional filter). */
  maxSize: number | null;
  /** Only files modified within the last N days. */
  modifiedWithinDays: number | null;
  /** Only files NOT modified in the last N days (older than N days). */
  notModifiedInDays: number | null;
  includeFiles: boolean;
  includeDirs: boolean;
  results: FileEntry[];
  totalFound: number;
  /** True when more matches exist than are displayed ("Showing 200 of 4,832"). */
  hasMore: boolean;
  /** True only when every accessible location in the scope was scanned. */
  searchComplete: boolean;
  /** True when the user cancelled the search mid-traversal. */
  cancelled: boolean;
  /** Directories that could not be read during the traversal. */
  inaccessibleCount: number;
  /** Filesystem entries examined (files + dirs). */
  scannedItems: number;
  truncated: boolean;
  loading: boolean;
  error: string | null;
  searched: boolean;
  requestId: number;

  setQuery(q: string): void;
  setRootDir(d: string): void;
  setExt(e: string): void;
  setMinSize(v: number | null): void;
  setMaxSize(v: number | null): void;
  setModifiedWithinDays(v: number | null): void;
  setNotModifiedInDays(v: number | null): void;
  setIncludeFiles(v: boolean): void;
  setIncludeDirs(v: boolean): void;
  beginRequest(): number;
  complete(requestId: number, result: SearchResult): void;
  fail(requestId: number, error: string): void;
  clear(): void;
}

export const useSearchStore = create<SearchState>()((set, get) => ({
  rootDir: '',
  query: '',
  ext: '',
  minSize: null,
  maxSize: null,
  modifiedWithinDays: null,
  notModifiedInDays: null,
  includeFiles: true,
  includeDirs: false,
  results: [],
  totalFound: 0,
  hasMore: false,
  searchComplete: true,
  cancelled: false,
  inaccessibleCount: 0,
  scannedItems: 0,
  truncated: false,
  loading: false,
  error: null,
  searched: false,
  requestId: 0,

  setQuery: (query) => set({ query }),
  setRootDir: (rootDir) => set({ rootDir }),
  setExt: (ext) => set({ ext }),
  setMinSize: (minSize) => set({ minSize }),
  setMaxSize: (maxSize) => set({ maxSize }),
  setModifiedWithinDays: (modifiedWithinDays) => set({ modifiedWithinDays }),
  setNotModifiedInDays: (notModifiedInDays) => set({ notModifiedInDays }),
  setIncludeFiles: (includeFiles) => set({ includeFiles }),
  setIncludeDirs: (includeDirs) => set({ includeDirs }),

  beginRequest: () => {
    const id = get().requestId + 1;
    set({ requestId: id, loading: true, error: null, searched: true, cancelled: false });
    return id;
  },

  complete: (requestId, result) => {
    if (get().requestId !== requestId) return;
    set({
      results: result.matches,
      totalFound: result.totalFound,
      hasMore: result.hasMore,
      searchComplete: result.complete,
      cancelled: result.cancelled,
      inaccessibleCount: result.inaccessibleCount,
      scannedItems: result.scannedItems,
      truncated: result.truncated,
      loading: false,
      error: null
    });
  },

  fail: (requestId, error) => {
    if (get().requestId !== requestId) return;
    set({
      results: [],
      totalFound: 0,
      hasMore: false,
      searchComplete: true,
      cancelled: false,
      inaccessibleCount: 0,
      scannedItems: 0,
      truncated: false,
      loading: false,
      error
    });
  },

  clear: () =>
    set({
      results: [],
      totalFound: 0,
      hasMore: false,
      searchComplete: true,
      cancelled: false,
      inaccessibleCount: 0,
      scannedItems: 0,
      truncated: false,
      loading: false,
      error: null,
      searched: false,
      requestId: 0
    })
}));
