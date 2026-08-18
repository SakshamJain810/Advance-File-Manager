import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import type { OperationResult } from '../shared/types';
import { ok, fail } from './fileOps';

// ---------------------------------------------------------------------------
// Secure credential store.
//
// Secrets (API keys, wrapped vault keys) are encrypted with Electron's
// safeStorage (OS-backed DPAPI on Windows) and stored in a single JSON file
// under the app's userData directory. The renderer NEVER receives secrets —
// only `set: true` flags. The cipher is injectable so unit tests can run
// without Electron.
// ---------------------------------------------------------------------------

export interface SecretCipher {
  /** Encrypt plaintext → base64 string. */
  encrypt(plain: string): string;
  /** Decrypt a base64 string → plaintext. Throws on failure. */
  decrypt(b64: string): string;
  /** True when the OS-backed store is usable. */
  isAvailable(): boolean;
}

let safeStorageCipher: SecretCipher | null = null;

/** The production cipher backed by Electron safeStorage (lazy, safe in tests). */
export function getSafeStorageCipher(): SecretCipher {
  if (safeStorageCipher) return safeStorageCipher;
  safeStorageCipher = {
    encrypt(plain) {
      // Lazy require: tests never reach here, and electron is unavailable in
      // vitest, so importing it at module scope would crash the test run.
      const { safeStorage } = require('electron') as typeof import('electron');
      if (!safeStorage.isEncryptionAvailable()) {
        throw new Error('Secure storage is not available on this system.');
      }
      return safeStorage.encryptString(plain).toString('base64');
    },
    decrypt(b64) {
      const { safeStorage } = require('electron') as typeof import('electron');
      if (!safeStorage.isEncryptionAvailable()) {
        throw new Error('Secure storage is not available on this system.');
      }
      return safeStorage.decryptString(Buffer.from(b64, 'base64'));
    },
    isAvailable() {
      try {
        const { safeStorage } = require('electron') as typeof import('electron');
        return safeStorage.isEncryptionAvailable();
      } catch {
        return false;
      }
    }
  };
  return safeStorageCipher;
}

export class CredentialStore {
  private cache: Record<string, string> | null = null;
  private readonly file: string;

  constructor(
    private readonly baseDir: string,
    private readonly cipher: SecretCipher = getSafeStorageCipher()
  ) {
    this.file = path.join(baseDir, 'credentials.bin');
  }

  private async load(): Promise<void> {
    if (this.cache) return;
    try {
      const raw = await fsp.readFile(this.file, 'utf8');
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      this.cache = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'string') this.cache[k] = v;
      }
    } catch {
      this.cache = {};
    }
  }

  private async persist(): Promise<void> {
    if (!this.cache) return;
    await fsp.mkdir(this.baseDir, { recursive: true });
    const tmp = `${this.file}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(this.cache), 'utf8');
    await fsp.rename(tmp, this.file);
  }

  /** Store a secret under `scope.key`. Never logs the value. */
  async set(scope: string, key: string, value: string): Promise<OperationResult> {
    try {
      if (!this.cipher.isAvailable()) return { ok: false, error: 'Secure storage is not available on this system.' };
      await this.load();
      const encrypted = this.cipher.encrypt(value);
      this.cache![`${scope}.${key}`] = encrypted;
      await this.persist();
      return ok();
    } catch (err) {
      return fail(err);
    }
  }

  /** Read a secret; resolves with null when absent or undecryptable. */
  async get(scope: string, key: string): Promise<string | null> {
    try {
      if (!this.cipher.isAvailable()) return null;
      await this.load();
      const b64 = this.cache![`${scope}.${key}`];
      if (!b64) return null;
      return this.cipher.decrypt(b64);
    } catch {
      return null;
    }
  }

  /** True when a secret exists (used for safe apiKeySet flags). */
  async has(scope: string, key: string): Promise<boolean> {
    await this.load();
    return Boolean(this.cache![`${scope}.${key}`]);
  }

  async delete(scope: string, key: string): Promise<OperationResult> {
    try {
      await this.load();
      const k = `${scope}.${key}`;
      if (!(k in this.cache!)) return ok();
      delete this.cache![k];
      await this.persist();
      return ok();
    } catch (err) {
      return fail(err);
    }
  }
}
