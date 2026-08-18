import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { app } from 'electron';
import type { OperationResult } from '../shared/types';
import type { FileMemoryEntry, MemoryResolveResult, MemoryType } from '../shared/memoryTypes';
import { matchMemory } from '../shared/memoryTypes';
import { ok } from './fileOps';

// ---------------------------------------------------------------------------
// Phase 19 — personal file memory (main process).
//
// Persisted to the user data dir. Only stores labels/paths/notes/timestamps —
// never secrets or file contents. The agent and UI can list, add, edit,
// delete and disable entries; disabled entries are kept but never used.
// Memory NEVER overrides an explicit current instruction. Paths are validated
// before saving (absolute Windows path, no traversal), verified against the
// real filesystem, and reported stale when they disappear — never redirected.
// ---------------------------------------------------------------------------

const MAX_ENTRIES = 100;

function memoryPath(): string {
  return path.join(app.getPath('userData'), 'file-memory.json');
}

async function readEntries(): Promise<FileMemoryEntry[]> {
  try {
    const raw = await fsp.readFile(memoryPath(), 'utf8');
    const data = JSON.parse(raw) as FileMemoryEntry[];
    if (!Array.isArray(data)) return [];
    return data.filter(
      (e) =>
        e &&
        typeof e.id === 'string' &&
        typeof e.label === 'string' &&
        (typeof e.type === 'string')
    );
  } catch {
    return [];
  }
}

async function writeEntries(entries: FileMemoryEntry[]): Promise<void> {
  await fsp.mkdir(path.dirname(memoryPath()), { recursive: true });
  await fsp.writeFile(memoryPath(), JSON.stringify(entries, null, 2), 'utf8');
}

function newId(): string {
  return `mem-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function isMemoryType(t: unknown): t is MemoryType {
  return t === 'preference' || t === 'location_hint' || t === 'workflow_preference' || t === 'project_context';
}

/**
 * Validate a remembered path. Must be an absolute Windows path ("C:\\...",
 * "C:/...", UNC) with no '..' segments and no invalid characters. Rejects
 * relative paths, bare words and traversal attempts before anything is saved.
 */
export function validateMemoryPath(p: unknown): string | null {
  if (typeof p !== 'string') return null;
  const trimmed = p.trim();
  if (!trimmed) return null;
  if (!/^[a-z]:[\\/]/i.test(trimmed) && !/^\\\\./.test(trimmed)) return null;
  if (trimmed.includes('..')) {
    // A '..' segment is only ever traversal inside a path (eg "C:\\..\\evil")
    // — Windows filenames cannot legally contain a literal '..' as a segment.
    return null;
  }
  if (/[<>:"|?*\u0000-\u001f]/.test(trimmed.replace(/^[a-z]:[\\/]/i, '').replace(/^\\\\/, ''))) return null;
  return trimmed;
}

/** True when a remembered path really exists on disk right now. */
async function pathExists(p: string): Promise<boolean> {
  try {
    await fsp.stat(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Verify every entry's path against the real filesystem and persist the
 * result. A path that no longer exists (renamed, moved, different machine) is
 * marked `stale` — it is never silently redirected somewhere else.
 */
export async function verifyMemoryPaths(): Promise<OperationResult<FileMemoryEntry[]>> {
  const entries = await readEntries();
  const now = Date.now();
  let changed = false;
  for (const e of entries) {
    const exists = e.path ? await pathExists(e.path) : false;
    const nextStale = Boolean(e.path) && !exists;
    if (e.stale !== nextStale || e.lastVerified !== now) {
      e.stale = nextStale;
      e.lastVerified = now;
      e.updatedAt = now;
      changed = true;
    }
  }
  if (changed) await writeEntries(entries);
  return ok(entries);
}

/** List entries, refreshing staleness against the real filesystem (cheap). */
export async function listMemory(): Promise<OperationResult<FileMemoryEntry[]>> {
  return ok(await withFreshStaleness(await readEntries()));
}

async function withFreshStaleness(entries: FileMemoryEntry[]): Promise<FileMemoryEntry[]> {
  for (const e of entries) {
    if (!e.path) continue;
    const exists = await pathExists(e.path);
    e.stale = !exists;
    if (exists && e.lastVerified === null) e.lastVerified = Date.now();
  }
  return entries;
}

export async function addMemory(input: {
  type: MemoryType;
  label: string;
  path?: string | null;
  note?: string;
}): Promise<OperationResult<FileMemoryEntry>> {
  const label = (input.label ?? '').trim();
  if (!label) return { ok: false, error: 'A label is required.' };
  if (!isMemoryType(input.type)) return { ok: false, error: 'Invalid memory type.' };
  if (input.path && input.path.length > 0) {
    const valid = validateMemoryPath(input.path);
    if (!valid) {
      return { ok: false, error: 'Invalid path — use an absolute Windows path (eg C:\\Users\\me\\Projects).' };
    }
  }
  const entries = await readEntries();
  const now = Date.now();
  const rawPath = input.path && input.path.length > 0 ? input.path.trim() : null;
  const entry: FileMemoryEntry = {
    id: newId(),
    type: input.type,
    label,
    path: rawPath,
    note: (input.note ?? '').trim(),
    disabled: false,
    createdAt: now,
    updatedAt: now,
    stale: rawPath ? !(await pathExists(rawPath)) : false,
    lastVerified: rawPath ? (await pathExists(rawPath)) ? now : null : null
  };
  // Trim to the cap after adding (safe cleanup).
  const next = [...entries, entry].slice(-MAX_ENTRIES);
  await writeEntries(next);
  return ok(entry);
}

export async function updateMemory(
  id: string,
  patch: Partial<Pick<FileMemoryEntry, 'label' | 'path' | 'note' | 'disabled'>> 
): Promise<OperationResult<FileMemoryEntry>> {
  const entries = await readEntries();
  const idx = entries.findIndex((e) => e.id === id);
  if (idx < 0) return { ok: false, error: 'Memory entry not found.' };
  const current = entries[idx];
  let nextPath = current.path;
  if (patch.path !== undefined) {
    if (patch.path && patch.path.length > 0) {
      const valid = validateMemoryPath(patch.path);
      if (!valid) {
        return { ok: false, error: 'Invalid path — use an absolute Windows path (eg C:\\Users\\me\\Projects).' };
      }
      nextPath = patch.path.trim();
    } else {
      nextPath = null;
    }
  }
  const now = Date.now();
  const next: FileMemoryEntry = {
    ...current,
    ...(patch.label !== undefined ? { label: patch.label.trim() } : {}),
    path: nextPath,
    ...(patch.note !== undefined ? { note: patch.note } : {}),
    ...(patch.disabled !== undefined ? { disabled: patch.disabled } : {}),
    updatedAt: now,
    // A path change re-verifies against the real filesystem immediately.
    stale: nextPath ? !(await pathExists(nextPath)) : false,
    lastVerified: nextPath ? (await pathExists(nextPath)) ? now : null : null
  };
  if (!next.label) return { ok: false, error: 'A label is required.' };
  entries[idx] = next;
  await writeEntries(entries);
  return ok(next);
}

export async function removeMemory(id: string): Promise<OperationResult> {
  const entries = await readEntries();
  const next = entries.filter((e) => e.id !== id);
  if (next.length === entries.length) return { ok: false, error: 'Memory entry not found.' };
  await writeEntries(next);
  return ok();
}

/**
 * Remove a memory by its label (agent "forget my resume"). Requires a UNIQUE
 * case-insensitive match — when several memories match, an explicit ambiguity
 * error is returned instead of guessing which one the user meant.
 */
export async function removeMemoryByLabel(label: string): Promise<OperationResult> {
  const q = label.trim().toLowerCase();
  if (!q) return { ok: false, error: 'Which memory should I forget? Tell me its label.' };
  const entries = await readEntries();
  const matches = entries.filter(
    (e) =>
      !e.disabled &&
      (e.label.toLowerCase() === q || e.label.toLowerCase().includes(q) || q.includes(e.label.toLowerCase()))
  );
  if (matches.length === 0) {
    return { ok: false, error: `No saved memory matches "${label.trim()}".` };
  }
  if (matches.length > 1) {
    return {
      ok: false,
      error: `Multiple memories match "${label.trim()}" (${matches.map((m) => `"${m.label}"`).join(', ')}). Which one should I forget?`
    };
  }
  const next = entries.filter((e) => e.id !== matches[0].id);
  await writeEntries(next);
  return ok();
}

export async function clearMemory(): Promise<OperationResult> {
  await writeEntries([]);
  return ok();
}

/**
 * Detailed resolution: "my AI projects" → real path, or an explicit
 * ambiguous/none/stale outcome with real candidates. Multiple matching
 * memories are NEVER guessed — the caller receives the candidates and decides
 * (the agent asks for clarification; the UI shows them).
 */
export async function resolveMemoryDetailed(query: string): Promise<MemoryResolveResult> {
  const entries = await withFreshStaleness(await readEntries());
  const matches = matchMemory(query, entries);
  if (matches.length === 0) {
    return { status: 'none', path: null, entry: null, candidates: [] };
  }
  // Tie-breaking is a guess — an equal-scoring ambiguity is reported, not resolved.
  const top = matches[0].score;
  const tied = matches.filter((m) => m.score === top);
  if (tied.length > 1) {
    return {
      status: 'ambiguous',
      path: null,
      entry: null,
      candidates: tied.map((m) => ({ id: m.entry.id, label: m.entry.label, path: m.entry.path }))
    };
  }
  const best = tied[0].entry;
  if (!best.path) {
    return { status: 'none', path: null, entry: best, candidates: [], reason: `"${best.label}" is remembered but has no path.` };
  }
  const exists = await pathExists(best.path);
  if (!exists) {
    return {
      status: 'stale',
      path: null,
      entry: best,
      candidates: [{ id: best.id, label: best.label, path: best.path }],
      reason: `"${best.label}" points to ${best.path}, which no longer exists.`
    };
  }
  return { status: 'unique', path: best.path, entry: best, candidates: [] };
}

/**
 * Agent/UI lookup: find the best memory entry for a phrase ("my AI projects",
 * "screenshots"). Returns the real path from the entry when one is set AND the
 * path exists on disk. Ambiguity / stale / no-path outcomes return null — never
 * guessed.
 */
export async function resolveMemoryPath(query: string): Promise<OperationResult<string | null>> {
  const res = await resolveMemoryDetailed(query);
  return ok(res.status === 'unique' ? res.path : null);
}
