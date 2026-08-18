import * as path from 'node:path';

// ---------------------------------------------------------------------------
// Copy Relative Path.
// Computes the path of each selected item relative to the current Explorer
// root, using real Windows separators ("\\"). Pure module — no Electron or
// filesystem access — so it is unit-testable and the renderer can never feed
// it anything but validated IPC input.
// ---------------------------------------------------------------------------

/** Normalize any separators to Windows backslashes. */
function toWindows(p: string): string {
  return p.replace(/\//g, '\\');
}

/**
 * True when `p` is inside `root` (root itself is allowed). Case-insensitive
 * comparison because Windows paths are case-insensitive — but only for the
 * containment check; the returned relative path uses the caller's casing.
 */
function isUnder(root: string, p: string): boolean {
  const normRoot = root.replace(/[\\/]+$/, '').toLowerCase();
  const normP = p.replace(/[\\/]+$/, '').toLowerCase();
  if (normP === normRoot) return true;
  return normP.startsWith(normRoot + '\\');
}

/**
 * Relative path of `item` from `root`, or null when the item is outside the
 * root. The caller decides the outside-root fallback (absolute path) so an
 * incorrect relative path is never produced — path.relative output that would
 * climb above the root ("..\\..\\x") is treated as "outside".
 */
export function relativePathFrom(root: string, item: string): string | null {
  const rel = path.relative(root, item);
  if (rel === '') return '';
  if (rel.startsWith('..')) return null;
  return toWindows(rel);
}

/**
 * One relative path per selected item (joined with newlines for the
 * clipboard). Items inside the root get their real relative path; items
 * outside the root fall back to the absolute path so the copied value is
 * always correct and never ambiguous. Empty selection yields an empty list.
 */
export function relativePathsFrom(root: string, items: string[]): string[] {
  const rootNorm = root.replace(/[\\/]+$/, '');
  return items.map((item) => {
    const rel = relativePathFrom(rootNorm, item);
    if (rel === null) return item; // outside the root → absolute fallback
    return rel === '' ? item : rel;
  });
}

/** True when every selected item lives inside the given root. */
export function allUnderRoot(root: string, items: string[]): boolean {
  return items.length > 0 && items.every((p) => isUnder(root, p));
}

export const relativePath = { relativePathFrom, relativePathsFrom, allUnderRoot };
