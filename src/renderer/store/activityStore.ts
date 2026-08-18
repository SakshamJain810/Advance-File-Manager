import { create } from 'zustand';
import type { SemanticColorState } from '../../shared/colorLanguage';

// ---------------------------------------------------------------------------
// Recent Activities — session-scoped log of REAL events only.
//
// Every entry is recorded from an actual app event (file operation, agent
// request, search completion, automation run). Nothing is invented: when no
// activity exists the UI renders an honest empty state. Entries live only in
// renderer memory and are cleared on restart — they are never persisted and
// never contain file contents.
// ---------------------------------------------------------------------------

export type ActivityKind = 'files' | 'agent' | 'search' | 'automation';

export interface ActivityEntry {
  id: string;
  kind: ActivityKind;
  /** Short action label, eg "Moved 12 items". */
  label: string;
  /** Optional supporting detail (destination, query, …). */
  detail?: string;
  /** Epoch ms when the real event happened. */
  time: number;
  /** Semantic treatment (from the shared color language). */
  tone: SemanticColorState;
}

const MAX_ENTRIES = 40;

let seq = 0;
function nextId(): string {
  seq += 1;
  return `act-${Date.now().toString(36)}-${seq}`;
}

interface ActivityState {
  activities: ActivityEntry[];
  /** Record a real event. Newest first; capped at MAX_ENTRIES. */
  record(entry: Omit<ActivityEntry, 'id' | 'time'>): void;
  clear(): void;
}

export const useActivityStore = create<ActivityState>()((set) => ({
  activities: [],
  record: (entry) =>
    set((s) => ({
      activities: [{ ...entry, id: nextId(), time: Date.now() }, ...s.activities].slice(0, MAX_ENTRIES)
    })),
  clear: () => set({ activities: [] })
}));
