import type { AppSettings, OperationResult, SearchOptions } from '../shared/types';

// ---------- IPC input sanity checks ----------
// The bridge types already constrain the renderer, but a compromised or buggy
// renderer can still send anything. Cheap type guards keep garbage out of the
// filesystem layer without changing the typed IPC architecture. Kept in a pure
// module (no Electron imports) so vitest can cover them directly.

export function invalidRequest(): OperationResult {
  return { ok: false, error: 'Invalid request.' };
}

export function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0;
}

export function isPathList(v: unknown): v is string[] {
  return Array.isArray(v) && v.every(isNonEmptyString);
}

export function isSearchOptions(v: unknown): v is SearchOptions {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  // Note: rootDir may legitimately be '' (the shared contract documents
  // "empty string = home directory"), so it only needs to be a string.
  return typeof o.rootDir === 'string' && typeof o.query === 'string';
}

export function isAppSettings(v: unknown): v is AppSettings {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  // Validate fields by type where present; persistence merges with defaults,
  // so partial objects are acceptable as long as the fields are well-typed.
  if ('showPreviewPanel' in o && typeof o.showPreviewPanel !== 'boolean') return false;
  if ('startupLocation' in o && o.startupLocation !== 'home' && o.startupLocation !== 'last') return false;
  if ('confirmDelete' in o && typeof o.confirmDelete !== 'boolean') return false;
  if ('lastDirectory' in o && o.lastDirectory !== null && typeof o.lastDirectory !== 'string') return false;
  return true;
}
