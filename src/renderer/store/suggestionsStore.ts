import { create } from 'zustand';
import type { FileEntry } from '../../shared/types';
import type { DuplicateGroup } from '../../shared/agentTypes';

export type SuggestionAction =
  | { kind: 'navigate'; path: string }
  | { kind: 'select'; path: string }
  | { kind: 'agent'; text: string }
  | { kind: 'route'; route: string };

export interface AgentSuggestion {
  id: string;
  title: string;
  detail: string;
  /** Semantic state for the badge treatment (from the color language). */
  tone: 'storage' | 'warning' | 'safe' | 'ai' | 'normal' | 'danger';
  action: SuggestionAction;
}

interface SuggestionsState {
  suggestions: AgentSuggestion[];
  loading: boolean;
  scannedDir: string | null;
  lastError: string | null;
  scannedAt: number | null;

  setLoading(loading: boolean): void;
  setSuggestions(suggestions: AgentSuggestion[], dir: string): void;
  setError(error: string | null): void;
  clear(): void;
}

export const useSuggestionsStore = create<SuggestionsState>()((set) => ({
  suggestions: [],
  loading: false,
  scannedDir: null,
  lastError: null,
  scannedAt: null,

  setLoading: (loading) => set({ loading }),
  setSuggestions: (suggestions, scannedDir) =>
    set({ suggestions, scannedDir, lastError: null, scannedAt: Date.now(), loading: false }),
  setError: (lastError) => set({ lastError, loading: false }),
  clear: () => set({ suggestions: [], loading: false, scannedDir: null, lastError: null })
}));

/** Build a suggestion from real scan data. */
export function fileSuggestion(
  id: string,
  title: string,
  detail: string,
  tone: AgentSuggestion['tone'],
  action: SuggestionAction
): AgentSuggestion {
  return { id, title, detail, tone, action };
}

export function entryToPath(entry: FileEntry): string {
  return entry.path;
}

export type { DuplicateGroup };
