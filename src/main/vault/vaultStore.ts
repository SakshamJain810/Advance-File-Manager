import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import type { OperationResult } from '../../shared/types';
import type { VaultBatchResult, VaultChangePasswordRequest, VaultItem, VaultLockRequest, VaultSettings, VaultStatus, VaultUnlockRequest } from '../../shared/vaultTypes';
import { CredentialStore } from '../credentialStore';
import {
  KEY_LENGTH,
  decryptBuffer,
  decryptFileStream,
  deriveKey,
  encryptBuffer,
  encryptFileStream,
  ensureDir,
  randomSalt,
  rekeyFileStream,
  rmfile,
  rmrf,
  safeEqualHex,
  tempSibling
} from './crypto';

// ---------------------------------------------------------------------------
// Secure Vault.
//
// Model: locked items are MOVED into an encrypted vault (AES-256-GCM blobs
// under the app's userData dir) after their plaintext is verified; the
// original is removed ONLY after verification succeeds (prepare → encrypt →
// verify → commit → remove). Unlock authenticates, decrypts back to the
// original location and verifies before committing. Locked content never
// exists in plaintext on disk and is therefore invisible to search, content
// search, duplicates, cleanup, analytics and the Agent.
//
// The master key is scrypt-derived from the password and never stored in
// plaintext. When "require auth after restart" is OFF, the derived key is
// persisted via the OS-backed credential store (safeStorage/DPAPI) so the
// session survives a restart without persisting the password itself.
// ---------------------------------------------------------------------------

const VERIFIER_TEXT = 'AFM-X-VAULT-VERIFIER-v1';
const CRED_SCOPE = 'vault';
const CRED_KEY = 'master-key';

interface VaultFileRecord {
  /** '' for a single-file entry; relative path for folder members. */
  rel: string;
  /** Blob filename under vault/blobs (no subdirectories). */
  blob: string;
  size: number;
  hash: string;
  iv: string;
  tag: string;
}

interface VaultEntry {
  id: string;
  originalPath: string;
  name: string;
  kind: 'file' | 'directory';
  size: number;
  lockedAt: number;
  files: VaultFileRecord[];
}

interface VaultIndex {
  version: 1;
  /**
   * Master key material. `salt` + `verifier` authenticate the password; the
   * optional `dataKey` is the KEK-wrapped random data-encryption key.
   *
   *  * New vaults (this version) ALWAYS wrap a random 32-byte data key: blobs
   *    are encrypted with the data key, so a password change only re-wraps the
   *    data key — existing locked items are never re-encrypted.
   *  * Legacy vaults (created before key-wrapping) have NO dataKey: blobs were
   *    encrypted directly with the password-derived key. They stay fully
   *    usable, and the first password change migrates them to the data key
   *    (one-time re-encryption, atomic with rollback).
   */
  master: { salt: string; verifier: { iv: string; tag: string; data: string }; dataKey?: { iv: string; tag: string; data: string } } | null;
  entries: VaultEntry[];
}

export interface VaultStoreOptions {
  baseDir: string;
  credentials: CredentialStore;
}

const DEFAULT_VAULT_SETTINGS: VaultSettings = {
  requireAuthAfterRestart: true,
  sessionTimeoutMinutes: 5
};

/** A fresh empty index — never shares a module-level array (entries are
 *  mutated in place by lock/unlock, so a shared reference would leak entries
 *  across instances and across restarts of the same process). */
function emptyIndex(): VaultIndex {
  return { version: 1, master: null, entries: [] };
}

export class VaultStore {
  private index: VaultIndex | null = null;
  private masterKey: Buffer | null = null;
  private authenticated = false;
  private settings: VaultSettings = { ...DEFAULT_VAULT_SETTINGS };
  private settingsLoaded = false;
  private lockTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly baseDir: string;
  private readonly blobsDir: string;
  private readonly credentials: CredentialStore;

  constructor(opts: VaultStoreOptions) {
    this.baseDir = opts.baseDir;
    this.blobsDir = path.join(this.baseDir, 'blobs');
    this.credentials = opts.credentials;
  }

  // -------------------------------------------------------------------------
  // Path helpers
  // -------------------------------------------------------------------------

  private indexFile(): string {
    return path.join(this.baseDir, 'index.json');
  }

  private settingsFile(): string {
    return path.join(this.baseDir, 'settings.json');
  }

  private blobPath(blob: string): string {
    return path.join(this.blobsDir, blob);
  }

  private isInsideVault(p: string): boolean {
    const norm = path.normalize(p).toLowerCase();
    const base = path.normalize(this.baseDir).toLowerCase();
    return norm === base || norm.startsWith(`${base}\\`) || norm.startsWith(`${base}/`);
  }

  // -------------------------------------------------------------------------
  // Persistence
  // -------------------------------------------------------------------------

  private async loadIndex(): Promise<VaultIndex> {
    if (this.index) return this.index;
    try {
      const raw = await fsp.readFile(this.indexFile(), 'utf8');
      const parsed = JSON.parse(raw) as VaultIndex;
      if (parsed && parsed.version === 1 && Array.isArray(parsed.entries)) {
        this.index = parsed;
      } else {
        this.index = emptyIndex();
      }
    } catch {
      this.index = emptyIndex();
    }
    if (!this.index.master) this.index.master = null;
    return this.index;
  }

  private async saveIndex(): Promise<void> {
    if (!this.index) return;
    await ensureDir(this.baseDir);
    const tmp = `${this.indexFile()}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(this.index, null, 2), 'utf8');
    await fsp.rename(tmp, this.indexFile());
  }

  private async loadSettings(): Promise<VaultSettings> {
    if (this.settingsLoaded) return this.settings;
    try {
      const raw = await fsp.readFile(this.settingsFile(), 'utf8');
      const parsed = JSON.parse(raw) as Partial<VaultSettings>;
      this.settings = {
        requireAuthAfterRestart:
          typeof parsed.requireAuthAfterRestart === 'boolean' ? parsed.requireAuthAfterRestart : DEFAULT_VAULT_SETTINGS.requireAuthAfterRestart,
        sessionTimeoutMinutes:
          typeof parsed.sessionTimeoutMinutes === 'number' && parsed.sessionTimeoutMinutes >= 0
            ? Math.floor(parsed.sessionTimeoutMinutes)
            : DEFAULT_VAULT_SETTINGS.sessionTimeoutMinutes
      };
    } catch {
      this.settings = { ...DEFAULT_VAULT_SETTINGS };
    }
    this.settingsLoaded = true;
    return this.settings;
  }

  private async saveSettingsToDisk(): Promise<void> {
    await ensureDir(this.baseDir);
    const tmp = `${this.settingsFile()}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(this.settings, null, 2), 'utf8');
    await fsp.rename(tmp, this.settingsFile());
  }

  // -------------------------------------------------------------------------
  // Session / authentication
  // -------------------------------------------------------------------------

  private scheduleAutoLock(): void {
    if (this.lockTimer) clearTimeout(this.lockTimer);
    this.lockTimer = null;
    const minutes = this.settings.sessionTimeoutMinutes;
    if (minutes <= 0) return;
    this.lockTimer = setTimeout(() => {
      this.authenticated = false;
      this.masterKey = null;
    }, minutes * 60 * 1000);
  }

  /** Authenticate with the vault password; true on success. */
  async authenticate(password: string): Promise<{ ok: boolean; error?: string }> {
    if (typeof password !== 'string' || password.length < 8) {
      return { ok: false, error: 'Password must be at least 8 characters.' };
    }
    const index = await this.loadIndex();
    if (!index.master) return { ok: false, error: 'The vault has no password yet.' };
    try {
      const key = await deriveKey(password, Buffer.from(index.master.salt, 'base64'));
      const plain = decryptBuffer(key, index.master.verifier);
      if (plain.toString('utf8') !== VERIFIER_TEXT) return { ok: false, error: 'Incorrect password.' };
      // Key-wrapped vaults hold a random data key; the password-derived key
      // only unwraps it. Legacy vaults use the password-derived key directly.
      this.masterKey = index.master.dataKey ? decryptBuffer(key, index.master.dataKey) : key;
      this.authenticated = true;
      this.scheduleAutoLock();
      return { ok: true };
    } catch {
      return { ok: false, error: 'Incorrect password.' };
    }
  }

  /** Try to restore the session from the persisted (DPAPI-wrapped) key. */
  async tryAutoAuthenticate(): Promise<boolean> {
    try {
      const settings = await this.loadSettings();
      if (settings.requireAuthAfterRestart) return false;
      const b64 = await this.credentials.get(CRED_SCOPE, CRED_KEY);
      if (!b64) return false;
      this.masterKey = Buffer.from(b64, 'base64');
      this.authenticated = true;
      this.scheduleAutoLock();
      return true;
    } catch {
      return false;
    }
  }

  private async persistKeyForRestart(shouldPersist: boolean): Promise<void> {
    if (!this.masterKey) return;
    if (shouldPersist) {
      await this.credentials.set(CRED_SCOPE, CRED_KEY, this.masterKey.toString('base64'));
    } else {
      await this.credentials.delete(CRED_SCOPE, CRED_KEY);
    }
  }

  // -------------------------------------------------------------------------
  // Public: lock / unlock / status / settings / discovery
  // -------------------------------------------------------------------------

  /** Lock items. Every item follows prepare → encrypt → verify → commit →
   *  remove; a failed item leaves its source untouched and its temp data
   *  cleaned up, while already-committed items stay locked (honest partial).
   *
   *  Three distinct states are handled explicitly:
   *   1. UNINITIALIZED (no master key yet)  → the supplied password CREATES
   *      the vault (scrypt-derived key + verifier). There is no "existing
   *      password" to check — a wrong-looking first password simply becomes
   *      the vault's password.
   *   2. INITIALIZED + AUTHENTICATED session → locking uses the in-memory
   *      master key; no password is required.
   *   3. INITIALIZED, no active session      → the existing vault password is
   *      required and verified; it is never silently replaced.
   */
  async lock(request: VaultLockRequest): Promise<OperationResult<VaultBatchResult>> {
    try {
      if (!Array.isArray(request.paths) || request.paths.length === 0) {
        return { ok: false, error: 'No items specified to lock.' };
      }
      for (const p of request.paths) {
        if (!/^[a-z]:[\\/]/i.test(p)) return { ok: false, error: `Not an absolute path: ${p}` };
        if (this.isInsideVault(p)) return { ok: false, error: `Cannot lock the vault location: ${p}` };
      }

      const index = await this.loadIndex();
      await ensureDir(this.blobsDir);

      // Establish the vault key according to the CURRENT state (never guesses
      // between create/verify: an uninitialized vault has nothing to verify).
      let key: Buffer;
      if (!index.master) {
        // State 1 — first use: the dialog's password CREATES the vault. A
        // random data key is generated and wrapped by the password-derived
        // key, so future password changes never touch already-locked items.
        if (typeof request.password !== 'string' || request.password.length < 8) {
          return { ok: false, error: 'Password must be at least 8 characters.' };
        }
        const salt = randomSalt();
        const kek = await deriveKey(request.password, salt);
        const dek = randomBytes(KEY_LENGTH);
        index.master = {
          salt: salt.toString('base64'),
          verifier: encryptBuffer(kek, Buffer.from(VERIFIER_TEXT, 'utf8')),
          dataKey: encryptBuffer(kek, dek)
        };
        key = dek;
      } else if (this.authenticated && this.masterKey) {
        // State 2 — active session: reuse the in-memory master key.
        key = this.masterKey;
      } else {
        // State 3 — existing vault, no session: verify the existing password.
        if (typeof request.password !== 'string' || request.password.length === 0) {
          return { ok: false, error: 'Enter the vault password to lock more items.' };
        }
        key = await deriveKey(request.password, Buffer.from(index.master.salt, 'base64'));
        try {
          const plain = decryptBuffer(key, index.master.verifier);
          if (plain.toString('utf8') !== VERIFIER_TEXT) {
            return {
              ok: false,
              error:
                'This vault already has a password. Enter the existing vault password to lock more items — the vault uses one master password for all locked items.'
            };
          }
          // Key-wrapped vault: the session encrypts with the unwrapped data key.
          if (index.master.dataKey) key = decryptBuffer(key, index.master.dataKey);
        } catch {
          return { ok: false, error: 'Incorrect vault password.' };
        }
      }

      this.masterKey = key;
      this.authenticated = true;

      const succeeded: { path: string }[] = [];
      const failed: { path: string; error: string }[] = [];

      for (const p of request.paths) {
        const norm = path.normalize(p);
        if (index.entries.some((e) => samePath(e.originalPath, norm))) {
          failed.push({ path: p, error: 'Already locked.' });
          continue;
        }
        try {
          await this.lockOne(norm, key, index);
          succeeded.push({ path: p });
        } catch (err) {
          failed.push({ path: p, error: err instanceof Error ? err.message : 'Lock failed.' });
        }
      }

      // Persist the restart policy with the key so tryAutoAuthenticate agrees
      // with the user's choice after a restart.
      if (typeof request.requireAuthAfterRestart === 'boolean') {
        this.settings = { ...this.settings, requireAuthAfterRestart: request.requireAuthAfterRestart };
        await this.saveSettingsToDisk();
      }
      await this.persistKeyForRestart(!request.requireAuthAfterRestart);
      this.scheduleAutoLock();
      return {
        ok: failed.length === 0,
        data: { ok: failed.length === 0, succeeded, failed },
        error: failed.length > 0 ? `${failed.length} item(s) failed: ${failed[0].error}` : undefined
      };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Lock failed.' };
    }
  }

  /** Unlock items: authenticate (unless session already active), then restore
   *  each item to its original location and verify before committing. */
  async unlock(request: VaultUnlockRequest): Promise<OperationResult<VaultBatchResult>> {
    try {
      const index = await this.loadIndex();
      if (!this.authenticated) {
        const pwd = typeof request.password === 'string' ? request.password : '';
        const auth = await this.authenticate(pwd);
        if (!auth.ok) return { ok: false, error: auth.error };
      }
      const ids = Array.isArray(request.ids) && request.ids.length > 0 ? request.ids : index.entries.map((e) => e.id);
      const key = this.masterKey;
      if (!key) return { ok: false, error: 'Vault session is not available.' };

      const succeeded: { path: string }[] = [];
      const failed: { path: string; error: string }[] = [];
      for (const id of ids) {
        const entry = index.entries.find((e) => e.id === id);
        if (!entry) {
          failed.push({ path: id, error: 'Not found in the vault.' });
          continue;
        }
        try {
          await this.unlockOne(entry, key, index);
          succeeded.push({ path: entry.originalPath });
        } catch (err) {
          failed.push({ path: entry.originalPath, error: err instanceof Error ? err.message : 'Unlock failed.' });
        }
      }
      this.scheduleAutoLock();
      return {
        ok: failed.length === 0,
        data: { ok: failed.length === 0, succeeded, failed },
        error: failed.length > 0 ? `${failed.length} item(s) failed: ${failed[0].error}` : undefined
      };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Unlock failed.' };
    }
  }

  /** Safe list of locked items. */
  async list(): Promise<OperationResult<VaultItem[]>> {
    const index = await this.loadIndex();
    return {
      ok: true,
      data: index.entries.map((e) => ({
        id: e.id,
        originalPath: e.originalPath,
        name: e.name,
        kind: e.kind,
        size: e.size,
        lockedAt: e.lockedAt
      }))
    };
  }

  /** Vault status (safe, key-free). */
  async status(): Promise<VaultStatus> {
    const index = await this.loadIndex();
    const settings = await this.loadSettings();
    return {
      enabled: index.entries.length > 0,
      // The vault is "initialized" the moment a master key exists — even if it
      // currently holds zero items. This is what the UI keys the first-use
      // create-password flow off (never entries.length).
      initialized: index.master !== null,
      lockedCount: index.entries.length,
      authenticated: this.authenticated,
      requireAuthAfterRestart: settings.requireAuthAfterRestart,
      sessionTimeoutMinutes: settings.sessionTimeoutMinutes,
      // Fixed, enforced policy: unlocking/opening/previewing locked content
      // always requires authentication; copy/move/share/delete are blocked
      // entirely while an item is locked (content is not on disk).
      requireAuthFor: ['unlock', 'open', 'preview', 'copy', 'move', 'share', 'delete'],
      note: index.entries.length === 0 ? 'No items are locked yet.' : null
    };
  }

  async getSettings(): Promise<VaultSettings> {
    return this.loadSettings();
  }

  async saveSettings(patch: Partial<VaultSettings>): Promise<OperationResult<VaultSettings>> {
    const settings = await this.loadSettings();
    if (typeof patch.requireAuthAfterRestart === 'boolean') {
      settings.requireAuthAfterRestart = patch.requireAuthAfterRestart;
    }
    if (typeof patch.sessionTimeoutMinutes === 'number' && patch.sessionTimeoutMinutes >= 0) {
      settings.sessionTimeoutMinutes = Math.floor(patch.sessionTimeoutMinutes);
    }
    this.settings = settings;
    await this.saveSettingsToDisk();
    // Applying the persistence policy immediately.
    await this.persistKeyForRestart(!settings.requireAuthAfterRestart);
    this.scheduleAutoLock();
    return { ok: true, data: { ...settings } };
  }

  /**
   * Create (first use) or change (existing vault) the SINGLE master password.
   *
   * CREATE (vault uninitialized): `currentPassword` is ignored — newPassword
   * initializes the master key (scrypt KEK + wrapped random data key). There is
   * no "existing password" to check.
   *
   * ROTATE (vault initialized): `currentPassword` is ALWAYS required and
   * verified first. The wrapped data key is unwrapped with the current password
   * and re-wrapped with the new password — already-locked items are never
   * re-encrypted. Legacy vaults (blobs keyed by the old password-derived key)
   * are migrated to the data key inside the SAME atomic transaction.
   *
   * Any failure aborts before anything is modified: the existing password and
   * every locked item remain fully usable. Passwords are never persisted or
   * returned — only the safe status is.
   */
  async changePassword(request: VaultChangePasswordRequest): Promise<OperationResult<VaultStatus>> {
    const newPwd = typeof request.newPassword === 'string' ? request.newPassword : '';
    const confirm = typeof request.confirmNewPassword === 'string' ? request.confirmNewPassword : '';
    if (newPwd.length < 8) return { ok: false, error: 'Password must be at least 8 characters.' };
    if (newPwd !== confirm) return { ok: false, error: 'New passwords do not match.' };

    const index = await this.loadIndex();

    // ---- CREATE: the vault has never been initialized. ----
    if (!index.master) {
      try {
        const salt = randomSalt();
        const kek = await deriveKey(newPwd, salt);
        const dek = randomBytes(KEY_LENGTH);
        index.master = {
          salt: salt.toString('base64'),
          verifier: encryptBuffer(kek, Buffer.from(VERIFIER_TEXT, 'utf8')),
          dataKey: encryptBuffer(kek, dek)
        };
        await this.saveIndex();
        this.masterKey = dek;
        this.authenticated = true;
        await this.persistKeyForRestart(!(await this.loadSettings()).requireAuthAfterRestart);
        this.scheduleAutoLock();
        return { ok: true, data: await this.status() };
      } catch {
        return { ok: false, error: 'Vault password could not be created. Nothing was changed.' };
      }
    }

    // ---- ROTATE: current password always required. ----
    const current = typeof request.currentPassword === 'string' ? request.currentPassword : '';
    if (!current) return { ok: false, error: 'Enter the current vault password.' };

    const oldMaster = index.master ? { verifier: index.master.verifier, dataKey: index.master.dataKey } : null;
    const recordSnapshots = new Map<VaultFileRecord, { iv: string; tag: string }>();
    const migrated: { target: string; record: VaultFileRecord; iv: string; tag: string }[] = [];
    const backups: string[] = [];
    const attemptedNewPaths: string[] = [];
    let dek: Buffer;
    let kekOld: Buffer;
    try {
      kekOld = await deriveKey(current, Buffer.from(index.master.salt, 'base64'));
      const plain = decryptBuffer(kekOld, index.master.verifier);
      if (plain.toString('utf8') !== VERIFIER_TEXT) return { ok: false, error: 'Current vault password is incorrect.' };
      dek = index.master.dataKey ? decryptBuffer(kekOld, index.master.dataKey) : randomBytes(KEY_LENGTH);
    } catch {
      return { ok: false, error: 'Current vault password is incorrect.' };
    }

    const kekNew = await deriveKey(newPwd, Buffer.from(index.master.salt, 'base64'));
    const newVerifier = encryptBuffer(kekNew, Buffer.from(VERIFIER_TEXT, 'utf8'));
    const newDataKey = encryptBuffer(kekNew, dek);

    // Prove the NEW password actually unwraps the new material BEFORE any
    // change is made — "verify then report success", never the reverse.
    try {
      if (!decryptBuffer(kekNew, newDataKey).equals(dek)) throw new Error('unwrap mismatch');
      if (decryptBuffer(kekNew, newVerifier).toString('utf8') !== VERIFIER_TEXT) throw new Error('verifier mismatch');
    } catch {
      return { ok: false, error: 'Vault password could not be changed. Your existing password is still active.' };
    }

    try {
      // Legacy vault: re-encrypt every blob from the password key to the data
      // key in one streaming pass (verified). Nothing is swapped until every
      // new blob has been written AND verified.
      if (!index.master.dataKey && index.entries.length > 0) {
        for (const entry of index.entries) {
          for (const f of entry.files) {
            recordSnapshots.set(f, { iv: f.iv, tag: f.tag });
            const target = this.blobPath(f.blob);
            const newPath = `${target}.new`;
            attemptedNewPaths.push(newPath);
            const res = await rekeyFileStream(target, kekOld, f.iv, f.tag, newPath, dek);
            if (!safeEqualHex(res.hash, f.hash) || res.size !== f.size) {
              throw new Error('Migration verification failed.');
            }
            migrated.push({ target, record: f, iv: res.blob.iv, tag: res.blob.tag });
          }
        }
        // Atomic swap: original → .bak, verified new blob → original. The
        // .bak files stay until the index commit succeeds below.
        for (const m of migrated) {
          const backup = `${m.target}.bak`;
          await fsp.rename(m.target, backup);
          backups.push(backup);
          await fsp.rename(`${m.target}.new`, m.target);
        }
        for (const m of migrated) {
          m.record.iv = m.iv;
          m.record.tag = m.tag;
        }
      }

      // Commit the rotation (atomic index write).
      index.master.verifier = newVerifier;
      index.master.dataKey = newDataKey;
      await this.saveIndex();
      for (const b of backups) await rmfile(b);
    } catch {
      // Roll back completely: restore every original blob from its .bak, remove
      // any orphaned .new files, restore per-record metadata and the old master
      // material. The on-disk index was never written, so the vault stays in its
      // prior state and the old password keeps working.
      for (const b of backups.reverse()) {
        const target = b.replace(/\.bak$/, '');
        await rmfile(target);
        await fsp.rename(b, target).catch(() => undefined);
      }
      for (const n of attemptedNewPaths) await rmfile(n);
      for (const [rec, snap] of recordSnapshots) {
        rec.iv = snap.iv;
        rec.tag = snap.tag;
      }
      if (index.master && oldMaster) {
        index.master.verifier = oldMaster.verifier;
        // undefined for legacy vaults — JSON.stringify omits the key.
        index.master.dataKey = oldMaster.dataKey;
      }
      return { ok: false, error: 'Vault password could not be changed. Your existing password is still active.' };
    }

    // Session: the data key is unchanged, so the authenticated session stays
    // valid; re-persist it under the same restart policy (legacy sessions had
    // the password key persisted — replace it with the data key).
    this.masterKey = dek;
    this.authenticated = true;
    await this.persistKeyForRestart(!(await this.loadSettings()).requireAuthAfterRestart);
    this.scheduleAutoLock();
    return { ok: true, data: await this.status() };
  }

  /**
   * SAFE reset for a FORGOTTEN password — ONLY for an initialized vault that
   * currently holds ZERO locked entries. This is the recovery path the app
   * exposes: the password itself can never be recovered (it is never stored),
   * so when there is nothing encrypted left to protect, the empty vault's
   * security metadata is discarded and a fresh password can be created.
   *
   * Safety gates (all enforced in the main process — the renderer can never
   * delete vault metadata directly):
   *   1. the vault MUST be initialized (a password exists);
   *   2. the index MUST hold zero entries;
   *   3. the blobs dir MUST contain no encrypted blob files (a stray blob means
   *      locked content exists despite an empty index → abort);
   *   4. NO LIVE transaction may be running — a freshly-touched `.tmp-*` dir
   *      (or a .new/.bak password-migration artifact) aborts the reset, while
   *      STALE empty leftover temp dirs from completed/crashed operations are
   *      cleaned up so they can never permanently block the reset.
   *
   * On success only the empty-vault metadata is removed (master salt, verifier,
   * wrapped data key, session, persisted restart key, empty-vault settings).
   * User files are never touched. No password is ever created here — the normal
   * first-use create flow follows.
   */
  async resetEmpty(): Promise<OperationResult<VaultStatus>> {
    try {
      const index = await this.loadIndex();
      if (!index.master) {
        return { ok: false, error: 'The vault has no password to reset.' };
      }
      if (index.entries.length > 0) {
        return { ok: false, error: 'Password recovery is unavailable while the vault contains locked items.' };
      }
      // No encrypted blobs may remain — even with an empty index, any blob is
      // locked content and must never be orphaned by a reset.
      const blobEntries = await fsp.readdir(this.blobsDir).catch(() => [] as string[]);
      if (blobEntries.length > 0) {
        const hasBlob = blobEntries.some((n) => !n.endsWith('.new') && !n.endsWith('.bak'));
        return {
          ok: false,
          error: hasBlob
            ? 'Cannot reset: the vault still contains encrypted content.'
            : 'Cannot reset: a password change is in progress. Finish or cancel it, then reset.'
        };
      }
      // No LIVE lock transaction may be running. lockOne writes blob/verify
      // files into its `.tmp-*` dir continuously and removes the dir in BOTH
      // the success and failure paths — so a `.tmp-*` entry that has not been
      // touched for a while is a STALE leftover from a completed or crashed
      // operation. It holds only vault-internal temp data (user files are
      // removed only after commit), so it is cleaned up rather than blocking
      // the reset forever. A freshly-touched dir means a real lock could be
      // mid-flight (its dir is only empty during the brief pre-write window)
      // → keep the concurrency protection and block.
      const LIVE_TMP_WINDOW_MS = 5 * 60 * 1000;
      const rootEntries = await fsp.readdir(this.baseDir).catch(() => [] as string[]);
      for (const name of rootEntries) {
        if (!name.startsWith('.tmp-')) continue;
        const p = path.join(this.baseDir, name);
        let tmpStat: Awaited<ReturnType<typeof fsp.stat>> | null = null;
        try {
          tmpStat = await fsp.stat(p);
        } catch {
          // Gone already (or unreadable) — not a live operation.
        }
        if (tmpStat && tmpStat.isDirectory() && tmpStat.mtimeMs > Date.now() - LIVE_TMP_WINDOW_MS) {
          return { ok: false, error: 'Cannot reset: a vault operation is in progress. Try again.' };
        }
        // Stale leftover — remove it and continue.
        await rmrf(p);
      }

      // Commit the reset as an atomic index write (master → null). If this
      // fails, the on-disk index is untouched — restore the in-memory state so
      // the live session still matches the vault.
      const oldMaster = index.master;
      const oldEntries = index.entries;
      index.master = null;
      index.entries = [];
      try {
        await this.saveIndex();
      } catch {
        index.master = oldMaster;
        index.entries = oldEntries;
        return { ok: false, error: 'Could not reset the empty vault. Nothing was changed.' };
      }

      // Post-commit cleanup — the reset is already committed, so a hiccup here
      // must not report failure.
      if (this.lockTimer) {
        clearTimeout(this.lockTimer);
        this.lockTimer = null;
      }
      this.masterKey = null;
      this.authenticated = false;
      await this.credentials.delete(CRED_SCOPE, CRED_KEY).catch(() => undefined);
      this.settings = { ...DEFAULT_VAULT_SETTINGS };
      this.settingsLoaded = true;
      await this.saveSettingsToDisk().catch(() => undefined);
      return { ok: true, data: await this.status() };
    } catch {
      return { ok: false, error: 'Could not reset the empty vault. Nothing was changed.' };
    }
  }

  /** True when a path is currently locked (exact or inside a locked folder). */
  async isLockedPath(p: string): Promise<boolean> {
    const index = await this.loadIndex();
    const norm = path.normalize(p).toLowerCase();
    return index.entries.some((e) => {
      const base = path.normalize(e.originalPath).toLowerCase();
      return norm === base || norm.startsWith(`${base}\\`) || norm.startsWith(`${base}/`);
    });
  }

  /** Locked entries whose original location is DIRECTLY inside `dir` — these
   *  become the synthetic placeholders shown in the Explorer listing. */
  async lockedChildrenOf(dir: string): Promise<VaultItem[]> {
    const index = await this.loadIndex();
    const parent = path.normalize(dir).toLowerCase();
    return index.entries
      .filter((e) => path.dirname(path.normalize(e.originalPath)).toLowerCase() === parent)
      .map((e) => ({
        id: e.id,
        originalPath: e.originalPath,
        name: e.name,
        kind: e.kind,
        size: e.size,
        lockedAt: e.lockedAt
      }));
  }

  // -------------------------------------------------------------------------
  // Internals: lockOne / unlockOne
  // -------------------------------------------------------------------------

  private async lockOne(originalPath: string, key: Buffer, index: VaultIndex): Promise<void> {
    const tmpDir = path.join(this.baseDir, `.tmp-${randomUUID()}`);
    const id = randomUUID();
    const movedBlobs: string[] = [];
    const verifyFiles: string[] = [];
    try {
      const st = await fsp.stat(originalPath);
      const kind: 'file' | 'directory' = st.isDirectory() ? 'directory' : 'file';
      await ensureDir(tmpDir);

      // 1. Encrypt every plaintext file into the temp area, recording hashes.
      const files: VaultFileRecord[] = [];
      let totalSize = 0;
      if (kind === 'file') {
        const blobName = `${id}.blob`;
        const res = await encryptFileStream(originalPath, key, path.join(tmpDir, blobName));
        files.push({ rel: '', blob: blobName, size: res.size, hash: res.hash, iv: res.blob.iv, tag: res.blob.tag });
        totalSize = res.size;
      } else {
        const collected: { rel: string; abs: string }[] = [];
        await collectFiles(originalPath, collected);
        let i = 0;
        for (const f of collected) {
          const blobName = `${id}-${i}.blob`;
          const res = await encryptFileStream(f.abs, key, path.join(tmpDir, blobName));
          files.push({ rel: f.rel, blob: blobName, size: res.size, hash: res.hash, iv: res.blob.iv, tag: res.blob.tag });
          totalSize += res.size;
          i += 1;
        }
      }

      // 2. Verify: decrypt every blob and confirm the plaintext hash matches.
      for (const f of files) {
        const verifyFile = path.join(tmpDir, `verify-${f.blob}`);
        const res = await decryptFileStream(path.join(tmpDir, f.blob), key, f.iv, f.tag, verifyFile);
        verifyFiles.push(verifyFile);
        if (!safeEqualHex(res.hash, f.hash)) {
          throw new Error('Verification failed: decrypted content does not match the source.');
        }
        if (res.size !== f.size) {
          throw new Error('Verification failed: size mismatch.');
        }
      }

      // 3. Commit: move blobs into the vault, then record the entry.
      await ensureDir(this.blobsDir);
      for (const f of files) {
        const from = path.join(tmpDir, f.blob);
        const to = this.blobPath(f.blob);
        await fsp.rename(from, to);
        movedBlobs.push(to);
      }
      index.entries.push({
        id,
        originalPath,
        name: path.basename(originalPath),
        kind,
        size: totalSize,
        lockedAt: Date.now(),
        files
      });
      await this.saveIndex();

      // 4. Remove the original only after everything verified + committed.
      if (kind === 'file') {
        await fsp.unlink(originalPath);
      } else {
        await fsp.rm(originalPath, { recursive: true });
      }
      // 5. Clean up the temp area (blobs + verification copies were already
      //    renamed into the vault / are no longer needed). Never leak temp
      //    plaintext or verification data after a successful lock.
      await rmrf(tmpDir);
    } catch (err) {
      // Rollback: temp data + any moved blobs; the index was either not
      // written or written before this entry — remove the entry if present.
      await rmrf(tmpDir);
      for (const b of movedBlobs) await rmfile(b);
      for (const v of verifyFiles) await rmfile(v);
      const idx = index.entries.findIndex((e) => e.id === id);
      if (idx >= 0) index.entries.splice(idx, 1);
      throw err;
    }
  }

  private async unlockOne(entry: VaultEntry, key: Buffer, index: VaultIndex): Promise<void> {
    const restoredTemps: string[] = [];
    try {
      if (entry.kind === 'directory') {
        await ensureDir(entry.originalPath);
      }
      for (const f of entry.files) {
        const finalPath = f.rel ? path.join(entry.originalPath, f.rel) : entry.originalPath;
        // Never overwrite anything that exists at the original location.
        try {
          await fsp.access(finalPath);
          throw new Error(`A file already exists at the original location: ${f.rel || entry.name}`);
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
        }
        await ensureDir(path.dirname(finalPath));
        const tmp = tempSibling(finalPath);
        const res = await decryptFileStream(this.blobPath(f.blob), key, f.iv, f.tag, tmp);
        restoredTemps.push(tmp);
        if (!safeEqualHex(res.hash, f.hash)) {
          throw new Error(`Verification failed while restoring ${f.rel || entry.name}.`);
        }
        await fsp.rename(tmp, finalPath);
      }
      // Commit: drop the blobs + index entry only after full verification.
      for (const f of entry.files) {
        await rmfile(this.blobPath(f.blob));
      }
      const idx = index.entries.findIndex((e) => e.id === entry.id);
      if (idx >= 0) index.entries.splice(idx, 1);
      await this.saveIndex();
    } catch (err) {
      for (const t of restoredTemps) await rmfile(t);
      throw err;
    }
  }
}

/** Collect every plaintext file under a folder (cycle-safe), with rel paths. */
async function collectFiles(root: string, out: { rel: string; abs: string }[]): Promise<void> {
  const seen = new Set<string>();
  async function walk(dir: string, rel: string): Promise<void> {
    let real: string;
    try {
      real = await fsp.realpath(dir);
    } catch {
      real = dir;
    }
    if (seen.has(real)) return;
    seen.add(real);
    let names: string[];
    try {
      names = await fsp.readdir(dir);
    } catch {
      return;
    }
    for (const name of names) {
      const abs = path.join(dir, name);
      const childRel = rel ? `${rel}\\${name}` : name;
      let st;
      try {
        st = await fsp.stat(abs);
      } catch {
        continue;
      }
      if (st.isDirectory()) {
        await walk(abs, childRel);
      } else {
        out.push({ rel: childRel, abs });
      }
    }
  }
  await walk(root, '');
}

function samePath(a: string, b: string): boolean {
  return path.normalize(a).toLowerCase() === path.normalize(b).toLowerCase();
}

// ---------------------------------------------------------------------------
// Singleton accessor — created lazily so importing this module never touches
// Electron (vitest constructs its own VaultStore with a temp base dir).
// ---------------------------------------------------------------------------

let singleton: VaultStore | null = null;

export function getVaultStore(): VaultStore | null {
  if (singleton) return singleton;
  try {
    const { app } = require('electron') as typeof import('electron');
    const baseDir = `${app.getPath('userData')}\\vault`;
    singleton = new VaultStore({
      baseDir,
      credentials: new CredentialStore(`${app.getPath('userData')}\\secure`)
    });
  } catch {
    singleton = null;
  }
  return singleton;
}

export function resetVaultStoreSingleton(): void {
  singleton = null;
}
