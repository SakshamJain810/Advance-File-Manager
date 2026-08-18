// ---------------------------------------------------------------------------
// Secure Vault — shared contract.
//
// The vault stores locked items as AES-256-GCM encrypted blobs in the main
// process. The renderer never sees key material; it only receives safe item
// metadata (names, original locations, sizes, locked timestamps). Passwords
// cross IPC only inside lock/unlock requests and are never persisted.
// ---------------------------------------------------------------------------

/** A locked item's safe metadata (never includes key material or content). */
export interface VaultItem {
  id: string;
  /** Original absolute path the item was locked from. */
  originalPath: string;
  name: string;
  kind: 'file' | 'directory';
  /** Total plaintext size in bytes (computed at lock time). */
  size: number;
  lockedAt: number;
}

/** Overall vault status (safe). */
export interface VaultStatus {
  /** True when the vault holds at least one locked item. */
  enabled: boolean;
  /**
   * True when the vault has been INITIALIZED (a master password/key exists),
   * even when it currently holds zero items (eg after everything was
   * unlocked). Distinct from `enabled` so the UI can tell a truly first-use
   * flow (create a password) apart from an existing vault that is simply
   * empty right now (use the existing password / session).
   */
  initialized: boolean;
  lockedCount: number;
  /** True when the session is authenticated (unlock does not require a password). */
  authenticated: boolean;
  /** True when the master key is NOT persisted — auth is required after restart. */
  requireAuthAfterRestart: boolean;
  /** Minutes of inactivity before the session auto-locks; 0 = never. */
  sessionTimeoutMinutes: number;
  /** Enforced authentication policy (fixed, never toggleable to unsafe). */
  requireAuthFor: string[];
  /** Honest note (eg "no items locked yet"). */
  note: string | null;
}

/** Lock request — validated in the main process. */
export interface VaultLockRequest {
  /** Absolute paths of the items to lock (files and/or folders). */
  paths: string[];
  /**
   * Plaintext password (never stored; used to derive the key). Required to
   * CREATE a new vault, and required when locking more items into an existing
   * vault without an active session. Empty/absent when the session is already
   * authenticated — the in-memory master key is used instead.
   */
  password?: string;
  /** True = do NOT persist the key → authentication required after restart. */
  requireAuthAfterRestart: boolean;
}

/** Unlock request — authenticate first, then restore items. */
export interface VaultUnlockRequest {
  /** Ids to restore; empty = restore every item. */
  ids?: string[];
  /** Password (required when the session is not authenticated). */
  password?: string;
}

/**
 * Vault password management — create (first use) or rotate (existing vault).
 *
 * Passwords cross IPC only inside this request and are NEVER persisted or
 * returned. Validation lives in the main process; the renderer only receives
 * structured success/error results plus the safe vault status.
 *
 *  * Uninitialized vault  → currentPassword is ignored: newPassword CREATES the
 *    master key (scrypt KEK + wrapped random data key).
 *  * Initialized vault    → currentPassword is ALWAYS required and verified
 *    against the existing verifier before anything changes.
 */
export interface VaultChangePasswordRequest {
  /** Required when the vault is already initialized; absent for first use. */
  currentPassword?: string;
  newPassword: string;
  confirmNewPassword: string;
}

/** Result of a multi-item lock/unlock (honest per-item outcomes). */
export interface VaultBatchResult {
  ok: boolean;
  succeeded: { path: string }[];
  failed: { path: string; error: string }[];
}

export interface VaultSettings {
  requireAuthAfterRestart: boolean;
  sessionTimeoutMinutes: number;
}
