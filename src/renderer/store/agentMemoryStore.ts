import { create } from 'zustand';

// ---------------------------------------------------------------------------
// Agent memory foundation (local, session-oriented, honest).
//
// Remembers the user's recent agent requests and approved workflows so
// follow-up requests can inherit scope/criteria. Everything stays on this
// machine (localStorage) and never stores file *contents* — only short
// request texts, scope labels and timestamps.
// ---------------------------------------------------------------------------

export interface AgentMemoryEntry {
  /** The natural-language request text. */
  text: string;
  /** Human scope label that was used (eg "This PC", "C:", "Downloads"). */
  scopeLabel: string | null;
  timestamp: number;
}

const STORAGE_KEY = 'afm-x.agent.memory.v1';
const MAX_REQUESTS = 30;

function loadPersisted(): { recentRequests: AgentMemoryEntry[]; approvedWorkflows: string[] } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { recentRequests: [], approvedWorkflows: [] };
    const parsed = JSON.parse(raw) as { recentRequests?: unknown; approvedWorkflows?: unknown };
    const requests = Array.isArray(parsed.recentRequests)
      ? (parsed.recentRequests as AgentMemoryEntry[]).filter(
          (r) => r && typeof r.text === 'string'
        )
      : [];
    const workflows = Array.isArray(parsed.approvedWorkflows)
      ? parsed.approvedWorkflows.filter((w): w is string => typeof w === 'string')
      : [];
    return { recentRequests: requests, approvedWorkflows: workflows };
  } catch {
    return { recentRequests: [], approvedWorkflows: [] };
  }
}

interface AgentMemoryState {
  recentRequests: AgentMemoryEntry[];
  approvedWorkflows: string[];
  /** True once the persisted memory has been loaded. */
  loaded: boolean;

  load(): void;
  recordRequest(text: string, scopeLabel: string | null): void;
  recordApprovedWorkflow(label: string): void;
  clear(): void;
}

function persist(state: { recentRequests: AgentMemoryEntry[]; approvedWorkflows: string[] }): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage unavailable (private mode / quota) — memory is best-effort only.
  }
}

export const useAgentMemoryStore = create<AgentMemoryState>()((set, get) => ({
  recentRequests: [],
  approvedWorkflows: [],
  loaded: false,

  load: () => {
    if (get().loaded) return;
    const persisted = loadPersisted();
    set({ ...persisted, loaded: true });
  },

  recordRequest: (text, scopeLabel) => {
    const entry: AgentMemoryEntry = { text, scopeLabel, timestamp: Date.now() };
    const next = [
      entry,
      ...get().recentRequests.filter((r) => r.text !== text)
    ].slice(0, MAX_REQUESTS);
    const state = { recentRequests: next, approvedWorkflows: get().approvedWorkflows };
    set(state);
    persist(state);
  },

  recordApprovedWorkflow: (label) => {
    const next = [label, ...get().approvedWorkflows.filter((w) => w !== label)].slice(0, 20);
    const state = { recentRequests: get().recentRequests, approvedWorkflows: next };
    set(state);
    persist(state);
  },

  clear: () => {
    const state = { recentRequests: [], approvedWorkflows: [] };
    set(state);
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
  }
}));
