// ---------------------------------------------------------------------------
// Phase 19 — personal file memory types.
//
// Safe, user-managed memory of useful preferences/context ("My AI projects are
// in D:\\Projects", "Keep screenshots in my Screenshots folder"). Only stores
// paths, labels and timestamps — NEVER passwords, tokens, credentials or file
// contents. Priority is always CURRENT REQUEST > FILESYSTEM STATE > CURRENT
// CONTEXT > MEMORY > DEFAULT; memory never overrides an explicit instruction.
// ---------------------------------------------------------------------------

export type MemoryType = 'preference' | 'location_hint' | 'workflow_preference' | 'project_context';

export const MEMORY_TYPE_LABELS: Record<MemoryType, string> = {
  preference: 'Preference',
  location_hint: 'Location hint',
  workflow_preference: 'Workflow preference',
  project_context: 'Project context'
};

export interface FileMemoryEntry {
  id: string;
  type: MemoryType;
  /** Short label the user/agent can reference, eg "AI projects". */
  label: string;
  /** Real resolved path when the entry points at a location (may be null). */
  path: string | null;
  /** Free-form detail (eg "usually in D:\\Projects", "keep here"). */
  note: string;
  /** True when the user disabled this memory (kept, but not used). */
  disabled: boolean;
  createdAt: number;
  updatedAt: number;
  /**
   * True when the remembered path no longer exists on disk. Never silently
   * redirected — a stale entry stays stale until the user verifies/updates it.
   */
  stale: boolean;
  /** When the path was last verified to exist (ms). Null when never verified. */
  lastVerified: number | null;
}

export interface MemoryMatch {
  entry: FileMemoryEntry;
  /** How strongly the query matched the entry label/note (0-1). */
  score: number;
}

/**
 * Outcome of resolving a natural-language reference against saved memory.
 * Multiple matching memories are NEVER guessed — the caller gets an explicit
 * ambiguity state with the real candidates and decides (or asks the user).
 */
export type MemoryResolveStatus = 'unique' | 'ambiguous' | 'none' | 'stale';

export interface MemoryResolveResult {
  status: MemoryResolveStatus;
  /** Real path when status === 'unique' (verified to exist). */
  path: string | null;
  /** Matched entry when unique (its path may be null for preference memories). */
  entry: FileMemoryEntry | null;
  /** Real candidate labels when ambiguous — never guessed. */
  candidates: { id: string; label: string; path: string | null }[];
  /** Why a match could not be used (stale / no path). */
  reason?: string;
}

/** Pure matching helper (unit-testable): does a phrase reference an entry? */
export function matchMemory(
  query: string,
  entries: FileMemoryEntry[],
  type?: MemoryType
): MemoryMatch[] {
  const q = query.toLowerCase();
  const out: MemoryMatch[] = [];
  for (const e of entries) {
    if (e.disabled) continue;
    if (type && e.type !== type) continue;
    const label = e.label.toLowerCase();
    const note = e.note.toLowerCase();
    let score = 0;
    if (label && q.includes(label)) score = 1;
    else if (label && label.includes(q)) score = 0.8;
    if (note && q.includes(note)) score = Math.max(score, 0.7);
    if (score > 0) out.push({ entry: e, score });
  }
  return out.sort((a, b) => b.score - a.score);
}
