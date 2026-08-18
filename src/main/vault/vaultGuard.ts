import { getVaultStore, type VaultStore } from './vaultStore';

// ---------------------------------------------------------------------------
// Vault guard.
//
// Every agent tool executes through the ToolRegistry. Before a tool runs, the
// registry asks this guard whether any of its path arguments reference locked
// vault items. Locked content is NOT on disk, so most tools would fail with a
// plain "path does not exist" — but the guard returns an explicit, honest
// "that item is locked" answer instead, and guarantees no tool can bypass the
// lock through a rename, move, or descendant path.
// ---------------------------------------------------------------------------

/** Extract path-shaped arguments from a tool call for lock checking. */
export function pathArgsFrom(args: Record<string, unknown>): string[] {
  const out: string[] = [];
  const push = (v: unknown): void => {
    if (typeof v === 'string' && v.length > 0) out.push(v);
    else if (Array.isArray(v)) {
      for (const x of v) if (typeof x === 'string') out.push(x);
    }
  };
  for (const key of ['path', 'paths', 'sources', 'rootDir', 'destinationDir', 'targetPath', 'zipPath', 'destZip', 'destDir']) {
    if (key in args) push(args[key]);
  }
  return out;
}

/** Return a human message when ANY arg path is locked, else null. */
export async function firstLockedPathMessage(
  args: Record<string, unknown>,
  store: VaultStore | null = getVaultStore()
): Promise<string | null> {
  if (!store) return null;
  const candidates = pathArgsFrom(args);
  for (const p of candidates) {
    if (await store.isLockedPath(p)) {
      return 'That item is locked and requires authentication. Unlock it from the Secure Vault first.';
    }
  }
  return null;
}
