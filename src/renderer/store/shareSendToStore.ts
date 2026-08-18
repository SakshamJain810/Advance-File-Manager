import { create } from 'zustand';
import type { ShareDestination } from '../../shared/shareTypes';
import type { EntryKind } from '../../shared/types';

// ---------------------------------------------------------------------------
// Unified Share / Send To store.
//
// Holds the REAL discovered destinations, the current selection, and REAL
// usage history (recorded only when a destination actually executed). History
// powers the RECENT group — it is never fabricated.
// ---------------------------------------------------------------------------

export interface ShareUsageEntry {
  count: number;
  lastUsed: number;
}

const HISTORY_KEY = 'afm-x.share.history.v1';
const MAX_HISTORY = 20;

function loadHistory(): Record<string, ShareUsageEntry> {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, ShareUsageEntry> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const e = v as { count?: unknown; lastUsed?: unknown };
      if (e && typeof e.count === 'number' && typeof e.lastUsed === 'number') out[k] = { count: e.count, lastUsed: e.lastUsed };
    }
    return out;
  } catch {
    return {};
  }
}

function persistHistory(history: Record<string, ShareUsageEntry>): void {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
  } catch {
    // storage unavailable — history is best-effort only
  }
}

export interface ShareSendToState {
  isOpen: boolean;
  selectionPaths: string[];
  selectionKinds: EntryKind[];
  destinations: ShareDestination[];
  loading: boolean;
  /** Discovery / execution error (truthful, actionable). */
  error: string | null;
  warnings: string[];
  searchQuery: string;
  executingId: string | null;
  history: Record<string, ShareUsageEntry>;

  open(paths: string[], kinds: EntryKind[]): void;
  close(): void;
  setLoading(loading: boolean): void;
  setError(error: string | null): void;
  setWarnings(warnings: string[]): void;
  setDestinations(destinations: ShareDestination[]): void;
  setSearchQuery(query: string): void;
  setExecuting(id: string | null): void;
  /** Record real usage (called only after a successful execution). */
  recordSuccess(destinationId: string): void;
}

export const useShareSendToStore = create<ShareSendToState>()((set, get) => ({
  isOpen: false,
  selectionPaths: [],
  selectionKinds: [],
  destinations: [],
  loading: false,
  error: null,
  warnings: [],
  searchQuery: '',
  executingId: null,
  history: loadHistory(),

  open: (paths, kinds) =>
    set({
      isOpen: true,
      selectionPaths: paths,
      selectionKinds: kinds,
      destinations: [],
      loading: true,
      error: null,
      warnings: [],
      searchQuery: '',
      executingId: null
    }),
  close: () =>
    set({
      isOpen: false,
      selectionPaths: [],
      selectionKinds: [],
      destinations: [],
      loading: false,
      error: null,
      warnings: [],
      searchQuery: '',
      executingId: null
    }),
  setLoading: (loading) => set({ loading }),
  setError: (error) => set({ error, loading: false }),
  setWarnings: (warnings) => set({ warnings }),
  setDestinations: (destinations) => set({ destinations, loading: false }),
  setSearchQuery: (searchQuery) => set({ searchQuery }),
  setExecuting: (executingId) => set({ executingId }),
  recordSuccess: (destinationId) => {
    const prev = get().history[destinationId];
    const next: Record<string, ShareUsageEntry> = {
      ...get().history,
      [destinationId]: { count: (prev?.count ?? 0) + 1, lastUsed: Date.now() }
    };
    // Keep only the most recently used entries, capped.
    const sorted = Object.entries(next).sort((a, b) => b[1].lastUsed - a[1].lastUsed);
    const capped = Object.fromEntries(sorted.slice(0, MAX_HISTORY));
    set({ history: capped });
    persistHistory(capped);
  }
}));
