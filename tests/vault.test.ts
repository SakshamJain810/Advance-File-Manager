import { describe, it, expect } from 'vitest';
import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { CredentialStore, type SecretCipher } from '../src/main/credentialStore';
import {
  deriveKey,
  encryptBuffer,
  decryptBuffer,
  encryptFileStream,
  decryptFileStream,
  randomSalt,
  safeEqualHex,
  rmrf
} from '../src/main/vault/crypto';
import { VaultStore } from '../src/main/vault/vaultStore';
import { pathArgsFrom } from '../src/main/vault/vaultGuard';

// ---------------------------------------------------------------------------
// Secure Vault tests — ALL use temporary directories, never real user data.
// The credential store uses an injectable test cipher (no Electron).
// ---------------------------------------------------------------------------

/** Deterministic test cipher — base64-reverses the string (NOT secure; tests only). */
const TEST_CIPHER: SecretCipher = {
  encrypt: (plain: string) => Buffer.from(plain, 'utf8').toString('base64'),
  decrypt: (b64: string) => Buffer.from(b64, 'base64').toString('utf8'),
  isAvailable: () => true
};

async function tmpDir(prefix: string): Promise<string> {
  return fsp.mkdtemp(path.join(os.tmpdir(), `afm-${prefix}-`));
}

function makeVault(baseDir: string): VaultStore {
  const creds = new CredentialStore(path.join(baseDir, 'creds'), TEST_CIPHER);
  return new VaultStore({ baseDir: path.join(baseDir, 'vault'), credentials: creds });
}

async function seedFile(dir: string, name: string, content: string): Promise<string> {
  await fsp.mkdir(dir, { recursive: true });
  const p = path.join(dir, name);
  await fsp.writeFile(p, content, 'utf8');
  return p;
}

describe('vault crypto — modern primitives', () => {
  it('derives a deterministic 32-byte key from password + salt', async () => {
    const salt = randomSalt();
    expect(salt.length).toBe(16);
    const k1 = await deriveKey('correct horse battery', salt);
    const k2 = await deriveKey('correct horse battery', salt);
    expect(k1.length).toBe(32);
    expect(k1.equals(k2)).toBe(true);
  });

  it('different salts produce different keys for the same password', async () => {
    const k1 = await deriveKey('same password', randomSalt());
    const k2 = await deriveKey('same password', randomSalt());
    expect(k1.equals(k2)).toBe(false);
  });

  it('encrypt → decrypt round-trips with AES-256-GCM', async () => {
    const key = await deriveKey('roundtrip password', randomSalt());
    const blob = encryptBuffer(key, Buffer.from('secret contents', 'utf8'));
    const plain = decryptBuffer(key, blob);
    expect(plain.toString('utf8')).toBe('secret contents');
  });

  it('detects tampering (authenticated encryption integrity)', async () => {
    const key = await deriveKey('tamper password', randomSalt());
    const blob = encryptBuffer(key, Buffer.from('integrity matters', 'utf8'));
    const tampered = { ...blob, data: Buffer.from(blob.data).reverse().toString('base64') };
    expect(() => decryptBuffer(key, tampered)).toThrow();
  });

  it('fails safely on the WRONG password (verifier mismatch)', async () => {
    const key = await deriveKey('right password', randomSalt());
    const blob = encryptBuffer(key, Buffer.from('data', 'utf8'));
    const wrong = await deriveKey('wrong password', randomSalt());
    expect(() => decryptBuffer(wrong, blob)).toThrow();
  });
});

describe('vault crypto — file streaming', () => {
  it('encrypts and decrypts a file stream with matching hash', async () => {
    const dir = await tmpDir('stream');
    try {
      const src = await seedFile(dir, 'big.bin', 'x'.repeat(300_000) + 'tail');
      const key = await deriveKey('stream password', randomSalt());
      const blobFile = path.join(dir, 'out.blob');
      const res = await encryptFileStream(src, key, blobFile);
      expect(res.size).toBeGreaterThan(0);

      const outFile = path.join(dir, 'restored.bin');
      const dec = await decryptFileStream(blobFile, key, res.blob.iv, res.blob.tag, outFile);
      expect(safeEqualHex(dec.hash, res.hash)).toBe(true);
      const restored = await fsp.readFile(outFile, 'utf8');
      expect(restored).toBe('x'.repeat(300_000) + 'tail');
    } finally {
      await rmrf(dir);
    }
  });
});

describe('CredentialStore — secrets never in plaintext', () => {
  it('stores and retrieves secrets through the injectable cipher', async () => {
    const dir = await tmpDir('creds');
    try {
      const store = new CredentialStore(path.join(dir, 'secure'), TEST_CIPHER);
      const setRes = await store.set('ai', 'openai', 'sk-test-12345678');
      expect(setRes.ok).toBe(true);
      expect(await store.get('ai', 'openai')).toBe('sk-test-12345678');
      expect(await store.has('ai', 'openai')).toBe(true);
      expect(await store.has('ai', 'missing')).toBe(false);
      await store.delete('ai', 'openai');
      expect(await store.get('ai', 'openai')).toBeNull();
    } finally {
      await rmrf(dir);
    }
  });

  it('never writes the plaintext secret to disk', async () => {
    const dir = await tmpDir('creds');
    try {
      const secret = 'sk-super-secret-987654321';
      const store = new CredentialStore(path.join(dir, 'secure'), TEST_CIPHER);
      await store.set('ai', 'openai', secret);
      // Walk every file under the store dir — the plaintext must not appear.
      const files = await walkFiles(path.join(dir, 'secure'));
      expect(files.length).toBeGreaterThan(0);
      for (const f of files) {
        const raw = await fsp.readFile(f, 'utf8');
        expect(raw).not.toContain(secret);
      }
    } finally {
      await rmrf(dir);
    }
  });
});

async function walkFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walkFiles(p)));
    else out.push(p);
  }
  return out;
}

describe('VaultStore — file lock / unlock', () => {
  it('locks a file: encrypts, removes the original, lists it locked', async () => {
    const dir = await tmpDir('vault');
    try {
      const vault = makeVault(dir);
      const src = await seedFile(path.join(dir, 'docs'), 'notes.txt', 'top secret content');
      const res = await vault.lock({ paths: [src], password: 'password123', requireAuthAfterRestart: true });
      expect(res.ok).toBe(true);
      expect(res.data?.succeeded.length).toBe(1);
      // Original is gone; vault holds exactly one item.
      await expect(fsp.stat(src)).rejects.toThrow();
      const list = await vault.list();
      expect(list.data).toHaveLength(1);
      expect(list.data![0].name).toBe('notes.txt');
      expect(list.data![0].originalPath).toBe(src);
      expect(await vault.isLockedPath(src)).toBe(true);
    } finally {
      await rmrf(dir);
    }
  });

  it('unlock restores the exact original content', async () => {
    const dir = await tmpDir('vault');
    try {
      const vault = makeVault(dir);
      const src = await seedFile(path.join(dir, 'docs'), 'report.pdf', 'PDF-ish bytes');
      await vault.lock({ paths: [src], password: 'password123', requireAuthAfterRestart: true });
      const list = await vault.list();
      const id = list.data![0].id;
      const un = await vault.unlock({ ids: [id], password: 'password123' });
      expect(un.ok).toBe(true);
      expect(await fsp.readFile(src, 'utf8')).toBe('PDF-ish bytes');
      expect(await vault.isLockedPath(src)).toBe(false);
      expect((await vault.list()).data).toHaveLength(0);
    } finally {
      await rmrf(dir);
    }
  });

  it('rejects the wrong password and reveals nothing extra', async () => {
    const dir = await tmpDir('vault');
    try {
      const base = path.join(dir, 'vault');
      const credsDir = path.join(dir, 'creds');
      const src = await seedFile(path.join(dir, 'docs'), 'a.txt', 'content');
      {
        // Lock in one session (authenticated) — after locking, the session is
        // authenticated by design, so simulate a restart to test the password.
        const vault = new VaultStore({ baseDir: base, credentials: new CredentialStore(credsDir, TEST_CIPHER) });
        await vault.lock({ paths: [src], password: 'password123', requireAuthAfterRestart: true });
      }
      // Fresh instance = unauthenticated session.
      const vault2 = new VaultStore({ baseDir: base, credentials: new CredentialStore(credsDir, TEST_CIPHER) });
      const un = await vault2.unlock({ ids: [], password: 'not-the-password' });
      expect(un.ok).toBe(false);
      expect(un.error).toContain('password');
      // Still locked; nothing was restored.
      expect(await vault2.isLockedPath(src)).toBe(true);
    } finally {
      await rmrf(dir);
    }
  });

  it('validates password length and absolute paths', async () => {
    const dir = await tmpDir('vault');
    try {
      const vault = makeVault(dir);
      const src = await seedFile(path.join(dir, 'docs'), 'a.txt', 'x');
      const short = await vault.lock({ paths: [src], password: 'short', requireAuthAfterRestart: true });
      expect(short.ok).toBe(false);
      const rel = await vault.lock({ paths: ['docs/a.txt'], password: 'password123', requireAuthAfterRestart: true });
      expect(rel.ok).toBe(false);
      const none = await vault.lock({ paths: [], password: 'password123', requireAuthAfterRestart: true });
      expect(none.ok).toBe(false);
    } finally {
      await rmrf(dir);
    }
  });
});

describe('VaultStore — folders, nesting, multi-select', () => {
  it('locks a whole folder preserving nested structure', async () => {
    const dir = await tmpDir('vault');
    try {
      const vault = makeVault(dir);
      const proj = path.join(dir, 'Projects');
      await seedFile(path.join(proj, 'A'), 'one.txt', 'one');
      await seedFile(path.join(proj, 'B', 'C'), 'two.txt', 'two');
      const res = await vault.lock({ paths: [proj], password: 'password123', requireAuthAfterRestart: true });
      expect(res.ok).toBe(true);
      await expect(fsp.stat(proj)).rejects.toThrow();
      // Any descendant path is protected.
      expect(await vault.isLockedPath(path.join(proj, 'A', 'one.txt'))).toBe(true);

      const un = await vault.unlock({ ids: [], password: 'password123' });
      expect(un.ok).toBe(true);
      expect(await fsp.readFile(path.join(proj, 'B', 'C', 'two.txt'), 'utf8')).toBe('two');
    } finally {
      await rmrf(dir);
    }
  });

  it('locks multiple items in one request (files + folder)', async () => {
    const dir = await tmpDir('vault');
    try {
      const vault = makeVault(dir);
      const f1 = await seedFile(path.join(dir, 'm'), 'one.txt', '1');
      const f2 = await seedFile(path.join(dir, 'm'), 'two.txt', '2');
      const res = await vault.lock({ paths: [f1, f2], password: 'password123', requireAuthAfterRestart: true });
      expect(res.data?.succeeded.length).toBe(2);
      expect((await vault.list()).data).toHaveLength(2);
    } finally {
      await rmrf(dir);
    }
  });

  it('rejects locking the vault location itself', async () => {
    const dir = await tmpDir('vault');
    try {
      const vault = makeVault(dir);
      const res = await vault.lock({
        paths: [path.join(dir, 'vault')],
        password: 'password123',
        requireAuthAfterRestart: true
      });
      expect(res.ok).toBe(false);
      expect(res.error).toMatch(/vault location/i);
    } finally {
      await rmrf(dir);
    }
  });
});

describe('VaultStore — restart persistence & session', () => {
  it('requires auth again after restart when configured (default)', async () => {
    const dir = await tmpDir('vault');
    try {
      const base = path.join(dir, 'vault');
      const credsDir = path.join(dir, 'creds');
      const src = await seedFile(path.join(dir, 'docs'), 'note.md', 'secret');
      {
        const vault = new VaultStore({ baseDir: base, credentials: new CredentialStore(credsDir, TEST_CIPHER) });
        await vault.lock({ paths: [src], password: 'password123', requireAuthAfterRestart: true });
        expect((await vault.status()).authenticated).toBe(true);
      }
      // Fresh store = fresh session (simulated restart).
      const vault2 = new VaultStore({ baseDir: base, credentials: new CredentialStore(credsDir, TEST_CIPHER) });
      expect((await vault2.status()).authenticated).toBe(false);
      expect(await vault2.tryAutoAuthenticate()).toBe(false); // auth required after restart
      expect((await vault2.status()).authenticated).toBe(false);
      expect((await vault2.unlock({ ids: [], password: 'wrong' })).ok).toBe(false);
      expect((await vault2.unlock({ ids: [], password: 'password123' })).ok).toBe(true);
    } finally {
      await rmrf(dir);
    }
  });

  it('auto-authenticates after restart only when persistence is enabled', async () => {
    const dir = await tmpDir('vault');
    try {
      const base = path.join(dir, 'vault');
      const credsDir = path.join(dir, 'creds');
      const src = await seedFile(path.join(dir, 'docs'), 'note.md', 'secret');
      {
        const vault = new VaultStore({ baseDir: base, credentials: new CredentialStore(credsDir, TEST_CIPHER) });
        await vault.lock({ paths: [src], password: 'password123', requireAuthAfterRestart: false });
      }
      const vault2 = new VaultStore({ baseDir: base, credentials: new CredentialStore(credsDir, TEST_CIPHER) });
      expect(await vault2.tryAutoAuthenticate()).toBe(true);
      expect((await vault2.status()).authenticated).toBe(true);
      // Unlock without a password works in the authenticated session.
      expect((await vault2.unlock({ ids: [] })).ok).toBe(true);
    } finally {
      await rmrf(dir);
    }
  });

  it('reports locked children as placeholders for the Explorer', async () => {
    const dir = await tmpDir('vault');
    try {
      const vault = makeVault(dir);
      const parent = path.join(dir, 'docs');
      const a = await seedFile(parent, 'a.txt', 'aaa');
      await seedFile(parent, 'b.txt', 'bbb');
      await vault.lock({ paths: [a], password: 'password123', requireAuthAfterRestart: true });
      const children = await vault.lockedChildrenOf(parent);
      expect(children).toHaveLength(1);
      expect(children[0].name).toBe('a.txt');
      expect(children[0].kind).toBe('file');
      // The sibling is NOT a placeholder.
      expect(await vault.isLockedPath(path.join(parent, 'b.txt'))).toBe(false);
    } finally {
      await rmrf(dir);
    }
  });

  it('session timeout is persisted and 0 means never expire', async () => {
    const dir = await tmpDir('vault');
    try {
      const vault = makeVault(dir);
      const src = await seedFile(path.join(dir, 'docs'), 'a.txt', 'x');
      await vault.lock({ paths: [src], password: 'password123', requireAuthAfterRestart: true });
      expect((await vault.status()).authenticated).toBe(true);
      // 0 = never expire: the session stays authenticated after a wait.
      await vault.saveSettings({ sessionTimeoutMinutes: 0 });
      expect((await vault.getSettings()).sessionTimeoutMinutes).toBe(0);
      await new Promise((r) => setTimeout(r, 30));
      expect((await vault.status()).authenticated).toBe(true);
    } finally {
      await rmrf(dir);
    }
  });
});

describe('VaultStore — first-use initialization vs existing vault (regression)', () => {
  it('first use: locking creates the vault from the dialog password (no "Incorrect vault password")', async () => {
    const dir = await tmpDir('vault');
    try {
      const vault = makeVault(dir);
      const src = await seedFile(path.join(dir, 'docs'), 'first.txt', 'first use');
      const res = await vault.lock({ paths: [src], password: 'brand-new-password', requireAuthAfterRestart: true });
      expect(res.ok).toBe(true);
      // The vault is now initialized AND holds the item.
      const st = await vault.status();
      expect(st.initialized).toBe(true);
      expect(st.enabled).toBe(true);
      expect(st.lockedCount).toBe(1);
      expect(st.authenticated).toBe(true);
    } finally {
      await rmrf(dir);
    }
  });

  it('an initialized-but-empty vault is still "initialized" (never confused with first use)', async () => {
    const dir = await tmpDir('vault');
    try {
      const vault = makeVault(dir);
      const src = await seedFile(path.join(dir, 'docs'), 'a.txt', 'x');
      await vault.lock({ paths: [src], password: 'password123', requireAuthAfterRestart: true });
      // Unlock everything: entries drop to zero, the master key stays.
      await vault.unlock({ ids: [], password: 'password123' });
      const st = await vault.status();
      expect(st.initialized).toBe(true);
      expect(st.enabled).toBe(false);
      expect(st.lockedCount).toBe(0);
    } finally {
      await rmrf(dir);
    }
  });

  it('locking more items into an initialized vault requires the EXISTING password, never a new one', async () => {
    const dir = await tmpDir('vault');
    try {
      const base = path.join(dir, 'vault');
      const credsDir = path.join(dir, 'creds');
      const src = await seedFile(path.join(dir, 'docs'), 'a.txt', 'x');
      {
        const vault = new VaultStore({ baseDir: base, credentials: new CredentialStore(credsDir, TEST_CIPHER) });
        await vault.lock({ paths: [src], password: 'existing-pass-1', requireAuthAfterRestart: true });
      }
      // Fresh instance (restart) — NOT authenticated.
      const vault2 = new VaultStore({ baseDir: base, credentials: new CredentialStore(credsDir, TEST_CIPHER) });
      const other = await seedFile(path.join(dir, 'docs'), 'b.txt', 'y');
      // A brand-new password must be REJECTED (never silently replaces the master).
      const wrong = await vault2.lock({ paths: [other], password: 'different-password', requireAuthAfterRestart: true });
      expect(wrong.ok).toBe(false);
      expect(wrong.error).toMatch(/password/i);
      expect(await vault2.isLockedPath(other)).toBe(false);
      // The REAL existing password succeeds.
      const right = await vault2.lock({ paths: [other], password: 'existing-pass-1', requireAuthAfterRestart: true });
      expect(right.ok).toBe(true);
      expect(await vault2.isLockedPath(other)).toBe(true);
      // The original master password still unlocks.
      const un = await vault2.unlock({ ids: [], password: 'existing-pass-1' });
      expect(un.ok).toBe(true);
    } finally {
      await rmrf(dir);
    }
  });

  it('an authenticated session locks additional items WITHOUT re-entering the password', async () => {
    const dir = await tmpDir('vault');
    try {
      const vault = makeVault(dir);
      const a = await seedFile(path.join(dir, 'docs'), 'a.txt', 'x');
      await vault.lock({ paths: [a], password: 'password123', requireAuthAfterRestart: true });
      // lock() authenticates the session by design.
      const b = await seedFile(path.join(dir, 'docs'), 'b.txt', 'y');
      const res = await vault.lock({ paths: [b], requireAuthAfterRestart: true });
      expect(res.ok).toBe(true);
      expect(res.data?.succeeded.length).toBe(1);
    } finally {
      await rmrf(dir);
    }
  });

  it('lock rejects a too-short password on FIRST initialization (no default password)', async () => {
    const dir = await tmpDir('vault');
    try {
      const vault = makeVault(dir);
      const src = await seedFile(path.join(dir, 'docs'), 'a.txt', 'x');
      const short = await vault.lock({ paths: [src], password: 'short', requireAuthAfterRestart: true });
      expect(short.ok).toBe(false);
      expect(short.error).toMatch(/at least 8/i);
      // Nothing was created: vault is still uninitialized and source untouched.
      expect((await vault.status()).initialized).toBe(false);
      expect(await fsp.readFile(src, 'utf8')).toBe('x');
    } finally {
      await rmrf(dir);
    }
  });

  it('a failed lock rolls back: source untouched, no vault entry, no stray blobs', async () => {
    const dir = await tmpDir('vault');
    try {
      const vault = makeVault(dir);
      const good = await seedFile(path.join(dir, 'docs'), 'good.txt', 'good');
      const missing = path.join(dir, 'docs', 'missing.txt');
      const res = await vault.lock({ paths: [good, missing], password: 'password123', requireAuthAfterRestart: true });
      // The missing file fails honestly; the good one still locks (partial result).
      expect(res.ok).toBe(false);
      expect(res.data?.succeeded.map((s) => s.path)).toContain(good);
      expect(res.data?.failed[0].path).toBe(missing);
      expect((await vault.list()).data).toHaveLength(1);
      // No temp dirs were left behind.
      const leftovers = (await fsp.readdir(path.join(dir, 'vault')).catch(() => [])).filter((n) => n.startsWith('.tmp-'));
      expect(leftovers).toHaveLength(0);
    } finally {
      await rmrf(dir);
    }
  });
});

// ---------------------------------------------------------------------------
// Password management: create (first use) + rotation with key-wrapping.
// New vaults wrap a random data key, so rotation never touches locked items;
// legacy vaults (blobs keyed by the password-derived key) migrate atomically.
// ---------------------------------------------------------------------------

const VERIFIER_TEXT = 'AFM-X-VAULT-VERIFIER-v1';

/** Build a legacy-format vault by hand: master WITHOUT a wrapped data key, and
 *  blobs encrypted directly with the password-derived key (the pre-key-wrap
 *  scheme). Returns the original path of the locked item. */
async function makeLegacyVault(baseDir: string, password: string, fileContent: string): Promise<string> {
  const vaultDir = path.join(baseDir, 'vault');
  const blobsDir = path.join(vaultDir, 'blobs');
  await fsp.mkdir(blobsDir, { recursive: true });
  const salt = randomSalt();
  const kek = await deriveKey(password, salt);
  const src = await seedFile(baseDir, 'legacy-src.txt', fileContent);
  const blobName = 'legacy.blob';
  const res = await encryptFileStream(src, kek, path.join(blobsDir, blobName));
  const index = {
    version: 1,
    master: {
      salt: salt.toString('base64'),
      verifier: encryptBuffer(kek, Buffer.from(VERIFIER_TEXT, 'utf8'))
    },
    entries: [
      {
        id: 'legacy-entry',
        originalPath: src,
        name: 'legacy-src.txt',
        kind: 'file',
        size: res.size,
        lockedAt: Date.now(),
        files: [{ rel: '', blob: blobName, size: res.size, hash: res.hash, iv: res.blob.iv, tag: res.blob.tag }]
      }
    ]
  };
  await fsp.writeFile(path.join(vaultDir, 'index.json'), JSON.stringify(index, null, 2), 'utf8');
  // The legacy lock already removed the original.
  await fsp.unlink(src);
  return src;
}

describe('VaultStore — password management (create + key-wrapped rotation)', () => {
  it('first-use creation initializes the master password (create flow)', async () => {
    const dir = await tmpDir('vault');
    try {
      const vault = makeVault(dir);
      const res = await vault.changePassword({ newPassword: 'brand-new-pass', confirmNewPassword: 'brand-new-pass' });
      expect(res.ok).toBe(true);
      const st = await vault.status();
      expect(st.initialized).toBe(true);
      expect(st.enabled).toBe(false);
      // The created password authenticates (no default password exists).
      expect((await vault.authenticate('brand-new-pass')).ok).toBe(true);
      // A follow-up change REQUIRES the current password.
      const missing = await vault.changePassword({ newPassword: 'another-pass', confirmNewPassword: 'another-pass' });
      expect(missing.ok).toBe(false);
      expect(missing.error).toMatch(/current/i);
    } finally {
      await rmrf(dir);
    }
  });

  it('rejects an incorrect current password and leaves everything usable', async () => {
    const dir = await tmpDir('vault');
    try {
      const base = path.join(dir, 'vault');
      const credsDir = path.join(dir, 'creds');
      const src = await seedFile(path.join(dir, 'docs'), 'a.txt', 'content');
      {
        const vault = new VaultStore({ baseDir: base, credentials: new CredentialStore(credsDir, TEST_CIPHER) });
        await vault.lock({ paths: [src], password: 'correct-pass-1', requireAuthAfterRestart: true });
      }
      const vault2 = new VaultStore({ baseDir: base, credentials: new CredentialStore(credsDir, TEST_CIPHER) });
      const res = await vault2.changePassword({ currentPassword: 'wrong-current', newPassword: 'new-pass-1', confirmNewPassword: 'new-pass-1' });
      expect(res.ok).toBe(false);
      expect(res.error).toMatch(/incorrect/i);
      // Nothing changed: the correct password still unlocks the item.
      expect((await vault2.authenticate('correct-pass-1')).ok).toBe(true);
      expect((await vault2.unlock({ ids: [], password: 'correct-pass-1' })).ok).toBe(true);
    } finally {
      await rmrf(dir);
    }
  });

  it('rejects mismatched and too-short new passwords without changing anything', async () => {
    const dir = await tmpDir('vault');
    try {
      const vault = makeVault(dir);
      const src = await seedFile(path.join(dir, 'docs'), 'a.txt', 'x');
      await vault.lock({ paths: [src], password: 'password-123', requireAuthAfterRestart: true });
      const mismatch = await vault.changePassword({ currentPassword: 'password-123', newPassword: 'new-pass-1', confirmNewPassword: 'new-pass-2' });
      expect(mismatch.ok).toBe(false);
      expect(mismatch.error).toMatch(/do not match/i);
      const short = await vault.changePassword({ currentPassword: 'password-123', newPassword: 'short', confirmNewPassword: 'short' });
      expect(short.ok).toBe(false);
      expect(short.error).toMatch(/at least 8/i);
      // The vault is untouched: the old password still works.
      expect((await vault.authenticate('password-123')).ok).toBe(true);
      expect((await vault.unlock({ ids: [], password: 'password-123' })).ok).toBe(true);
    } finally {
      await rmrf(dir);
    }
  });

  it('a successful rotation swaps the password and keeps locked items decryptable', async () => {
    const dir = await tmpDir('vault');
    try {
      const base = path.join(dir, 'vault');
      const credsDir = path.join(dir, 'creds');
      const src = await seedFile(path.join(dir, 'docs'), 'secret.txt', 'rotate me safely');
      {
        const vault = new VaultStore({ baseDir: base, credentials: new CredentialStore(credsDir, TEST_CIPHER) });
        await vault.lock({ paths: [src], password: 'old-password-1', requireAuthAfterRestart: true });
        const res = await vault.changePassword({
          currentPassword: 'old-password-1',
          newPassword: 'new-password-1',
          confirmNewPassword: 'new-password-1'
        });
        expect(res.ok).toBe(true);
        expect(res.data?.initialized).toBe(true);
      }
      // Restart: the NEW password is authoritative; the old one is rejected.
      const vault2 = new VaultStore({ baseDir: base, credentials: new CredentialStore(credsDir, TEST_CIPHER) });
      expect((await vault2.authenticate('old-password-1')).ok).toBe(false);
      expect((await vault2.authenticate('new-password-1')).ok).toBe(true);
      // The locked item (encrypted with the unchanged data key) restores.
      const un = await vault2.unlock({ ids: [] });
      expect(un.ok).toBe(true);
      expect(await fsp.readFile(src, 'utf8')).toBe('rotate me safely');
    } finally {
      await rmrf(dir);
    }
  });

  it('lock accepts only the newly changed password after rotation', async () => {
    const dir = await tmpDir('vault');
    try {
      const base = path.join(dir, 'vault');
      const credsDir = path.join(dir, 'creds');
      const a = await seedFile(path.join(dir, 'docs'), 'a.txt', 'a');
      {
        const vault = new VaultStore({ baseDir: base, credentials: new CredentialStore(credsDir, TEST_CIPHER) });
        await vault.lock({ paths: [a], password: 'old-password-1', requireAuthAfterRestart: true });
        await vault.changePassword({
          currentPassword: 'old-password-1',
          newPassword: 'new-password-1',
          confirmNewPassword: 'new-password-1'
        });
      }
      const vault2 = new VaultStore({ baseDir: base, credentials: new CredentialStore(credsDir, TEST_CIPHER) });
      const b = await seedFile(path.join(dir, 'docs'), 'b.txt', 'b');
      const wrong = await vault2.lock({ paths: [b], password: 'old-password-1', requireAuthAfterRestart: true });
      expect(wrong.ok).toBe(false);
      const right = await vault2.lock({ paths: [b], password: 'new-password-1', requireAuthAfterRestart: true });
      expect(right.ok).toBe(true);
      expect(await vault2.isLockedPath(b)).toBe(true);
    } finally {
      await rmrf(dir);
    }
  });

  it('never persists or returns the password (create + rotate)', async () => {
    const dir = await tmpDir('vault');
    try {
      const vault = makeVault(dir);
      const created = await vault.changePassword({ newPassword: 'first-password', confirmNewPassword: 'first-password' });
      expect(created.ok).toBe(true);
      const changed = await vault.changePassword({
        currentPassword: 'first-password',
        newPassword: 'second-password',
        confirmNewPassword: 'second-password'
      });
      expect(changed.ok).toBe(true);
      // The safe status carries no password material back to the caller.
      expect(JSON.stringify(created.data)).not.toContain('first-password');
      expect(JSON.stringify(changed.data)).not.toContain('second-password');
      // Nothing on disk (index, settings, credential store) holds either password.
      for (const f of await walkFiles(dir)) {
        const raw = await fsp.readFile(f, 'utf8');
        expect(raw).not.toContain('first-password');
        expect(raw).not.toContain('second-password');
      }
    } finally {
      await rmrf(dir);
    }
  });

  it('legacy vaults migrate to the data key during a password change', async () => {
    const dir = await tmpDir('vault');
    try {
      const base = path.join(dir, 'vault');
      const credsDir = path.join(dir, 'creds');
      const src = await makeLegacyVault(dir, 'legacy-pass-1', 'legacy secret content');
      const vault = new VaultStore({ baseDir: base, credentials: new CredentialStore(credsDir, TEST_CIPHER) });
      expect((await vault.authenticate('legacy-pass-1')).ok).toBe(true);
      const res = await vault.changePassword({
        currentPassword: 'legacy-pass-1',
        newPassword: 'new-pass-1',
        confirmNewPassword: 'new-pass-1'
      });
      expect(res.ok).toBe(true);
      // Old password rejected; new password accepted.
      expect((await vault.authenticate('legacy-pass-1')).ok).toBe(false);
      expect((await vault.authenticate('new-pass-1')).ok).toBe(true);
      // The migrated blob decrypts under the data key (session is active).
      const un = await vault.unlock({ ids: [] });
      expect(un.ok).toBe(true);
      expect(await fsp.readFile(src, 'utf8')).toBe('legacy secret content');
      // The index now carries a wrapped data key; no password on disk.
      const indexRaw = await fsp.readFile(path.join(base, 'index.json'), 'utf8');
      expect(indexRaw).toContain('dataKey');
      expect(indexRaw).not.toContain('legacy-pass-1');
      expect(indexRaw).not.toContain('new-pass-1');
    } finally {
      await rmrf(dir);
    }
  });

  it('a failed rotation rolls back completely — the old password keeps working', async () => {
    const dir = await tmpDir('vault');
    try {
      const base = path.join(dir, 'vault');
      const credsDir = path.join(dir, 'creds');
      const src = await makeLegacyVault(dir, 'legacy-pass-1', 'still safe');
      // Corrupt the blob so the migration cannot decrypt/verify it.
      await fsp.writeFile(path.join(base, 'blobs', 'legacy.blob'), 'corrupted bytes', 'utf8');
      const vault = new VaultStore({ baseDir: base, credentials: new CredentialStore(credsDir, TEST_CIPHER) });
      const res = await vault.changePassword({
        currentPassword: 'legacy-pass-1',
        newPassword: 'new-pass-1',
        confirmNewPassword: 'new-pass-1'
      });
      expect(res.ok).toBe(false);
      expect(res.error).toMatch(/could not be changed/i);
      // Nothing changed: the old password still authenticates, the index is
      // still legacy (no dataKey), and no temp files were left behind.
      expect((await vault.authenticate('legacy-pass-1')).ok).toBe(true);
      const indexRaw = await fsp.readFile(path.join(base, 'index.json'), 'utf8');
      expect(indexRaw).not.toContain('dataKey');
      const leftovers = (await fsp.readdir(path.join(base, 'blobs')).catch(() => [])).filter(
        (n) => n.endsWith('.new') || n.endsWith('.bak')
      );
      expect(leftovers).toHaveLength(0);
      expect(src).toBeTruthy();
    } finally {
      await rmrf(dir);
    }
  });

  it('restart persistence keeps the rotated password authoritative', async () => {
    const dir = await tmpDir('vault');
    try {
      const base = path.join(dir, 'vault');
      const credsDir = path.join(dir, 'creds');
      const src = await seedFile(path.join(dir, 'docs'), 'a.txt', 'rotated across restarts');
      {
        const vault = new VaultStore({ baseDir: base, credentials: new CredentialStore(credsDir, TEST_CIPHER) });
        await vault.lock({ paths: [src], password: 'old-password-1', requireAuthAfterRestart: true });
        await vault.changePassword({
          currentPassword: 'old-password-1',
          newPassword: 'new-password-1',
          confirmNewPassword: 'new-password-1'
        });
      }
      // Simulated restart with requireAuthAfterRestart = true: no auto-auth.
      const vault2 = new VaultStore({ baseDir: base, credentials: new CredentialStore(credsDir, TEST_CIPHER) });
      expect(await vault2.tryAutoAuthenticate()).toBe(false);
      expect((await vault2.authenticate('new-password-1')).ok).toBe(true);
      expect((await vault2.unlock({ ids: [] })).ok).toBe(true);
      expect(await fsp.readFile(src, 'utf8')).toBe('rotated across restarts');
    } finally {
      await rmrf(dir);
    }
  });
});

// ---------------------------------------------------------------------------
// Reset Empty Vault — the SAFE forgotten-password path. Only ever available
// for an INITIALIZED vault holding ZERO locked entries; never bypasses a vault
// that still contains encrypted content; never creates a default password.
// ---------------------------------------------------------------------------

describe('VaultStore — reset empty vault (forgotten password)', () => {
  it('an initialized empty vault can be reset to first-use state', async () => {
    const dir = await tmpDir('vault');
    try {
      const base = path.join(dir, 'vault');
      const credsDir = path.join(dir, 'creds');
      // User file that must NEVER be touched by the reset.
      const userFile = await seedFile(path.join(dir, 'docs'), 'keep-me.txt', 'precious');
      {
        const vault = new VaultStore({ baseDir: base, credentials: new CredentialStore(credsDir, TEST_CIPHER) });
        await vault.changePassword({ newPassword: 'forgotten-pass', confirmNewPassword: 'forgotten-pass' });
        expect((await vault.status()).initialized).toBe(true);
      }
      const vault2 = new VaultStore({ baseDir: base, credentials: new CredentialStore(credsDir, TEST_CIPHER) });
      const res = await vault2.resetEmpty();
      expect(res.ok).toBe(true);
      const st = await vault2.status();
      expect(st.initialized).toBe(false);
      expect(st.enabled).toBe(false);
      expect(st.lockedCount).toBe(0);
      expect(st.authenticated).toBe(false);
      // User files are untouched.
      expect(await fsp.readFile(userFile, 'utf8')).toBe('precious');
      // The old verifier/salt/wrapped key are gone from the index.
      const indexRaw = await fsp.readFile(path.join(base, 'index.json'), 'utf8');
      expect(indexRaw).not.toContain('verifier');
      expect(indexRaw).not.toContain('salt');
      expect(indexRaw).not.toContain('dataKey');
      // The old password no longer authenticates (nothing left to verify against).
      expect((await vault2.authenticate('forgotten-pass')).ok).toBe(false);
    } finally {
      await rmrf(dir);
    }
  });

  it('normal create-password flow works immediately after a reset', async () => {
    const dir = await tmpDir('vault');
    try {
      const base = path.join(dir, 'vault');
      const credsDir = path.join(dir, 'creds');
      {
        const vault = new VaultStore({ baseDir: base, credentials: new CredentialStore(credsDir, TEST_CIPHER) });
        await vault.changePassword({ newPassword: 'old-pass-1', confirmNewPassword: 'old-pass-1' });
      }
      const vault2 = new VaultStore({ baseDir: base, credentials: new CredentialStore(credsDir, TEST_CIPHER) });
      expect((await vault2.resetEmpty()).ok).toBe(true);
      // First-use create flow works: new password of the user's choosing.
      const created = await vault2.changePassword({ newPassword: 'brand-new-pass', confirmNewPassword: 'brand-new-pass' });
      expect(created.ok).toBe(true);
      expect((await vault2.status()).initialized).toBe(true);
      expect((await vault2.authenticate('brand-new-pass')).ok).toBe(true);
      expect((await vault2.authenticate('old-pass-1')).ok).toBe(false);
    } finally {
      await rmrf(dir);
    }
  });

  it('a freshly created password works for Lock and Unlock after reset', async () => {
    const dir = await tmpDir('vault');
    try {
      const base = path.join(dir, 'vault');
      const credsDir = path.join(dir, 'creds');
      {
        const vault = new VaultStore({ baseDir: base, credentials: new CredentialStore(credsDir, TEST_CIPHER) });
        await vault.changePassword({ newPassword: 'old-pass-1', confirmNewPassword: 'old-pass-1' });
        expect((await vault.resetEmpty()).ok).toBe(true);
        await vault.changePassword({ newPassword: 'new-pass-1', confirmNewPassword: 'new-pass-1' });
      }
      // Restart: the reset + new password survive, and lock/unlock use it.
      const vault2 = new VaultStore({ baseDir: base, credentials: new CredentialStore(credsDir, TEST_CIPHER) });
      const src = await seedFile(path.join(dir, 'docs'), 'a.txt', 'locked with the new password');
      const wrong = await vault2.lock({ paths: [src], password: 'old-pass-1', requireAuthAfterRestart: true });
      expect(wrong.ok).toBe(false);
      const right = await vault2.lock({ paths: [src], password: 'new-pass-1', requireAuthAfterRestart: true });
      expect(right.ok).toBe(true);
      const un = await vault2.unlock({ ids: [], password: 'new-pass-1' });
      expect(un.ok).toBe(true);
      expect(await fsp.readFile(src, 'utf8')).toBe('locked with the new password');
    } finally {
      await rmrf(dir);
    }
  });

  it('reset is REJECTED when the vault contains locked entries', async () => {
    const dir = await tmpDir('vault');
    try {
      const base = path.join(dir, 'vault');
      const credsDir = path.join(dir, 'creds');
      const src = await seedFile(path.join(dir, 'docs'), 'secret.txt', 'protected');
      {
        const vault = new VaultStore({ baseDir: base, credentials: new CredentialStore(credsDir, TEST_CIPHER) });
        await vault.lock({ paths: [src], password: 'password-123', requireAuthAfterRestart: true });
      }
      const vault2 = new VaultStore({ baseDir: base, credentials: new CredentialStore(credsDir, TEST_CIPHER) });
      const res = await vault2.resetEmpty();
      expect(res.ok).toBe(false);
      expect(res.error).toMatch(/locked items/i);
      // The vault is intact: still initialized, item still locked and unlockable.
      expect((await vault2.status()).initialized).toBe(true);
      expect(await vault2.isLockedPath(src)).toBe(true);
      expect((await vault2.unlock({ ids: [], password: 'password-123' })).ok).toBe(true);
    } finally {
      await rmrf(dir);
    }
  });

  it('reset is REJECTED when encrypted blobs exist despite an empty index', async () => {
    const dir = await tmpDir('vault');
    try {
      const base = path.join(dir, 'vault');
      const credsDir = path.join(dir, 'creds');
      {
        const vault = new VaultStore({ baseDir: base, credentials: new CredentialStore(credsDir, TEST_CIPHER) });
        await vault.changePassword({ newPassword: 'password-123', confirmNewPassword: 'password-123' });
      }
      // Plant an orphaned encrypted blob in the blobs dir (locked content).
      await fsp.mkdir(path.join(base, 'blobs'), { recursive: true });
      await fsp.writeFile(path.join(base, 'blobs', 'orphan.blob'), 'encrypted-ish', 'utf8');
      const vault2 = new VaultStore({ baseDir: base, credentials: new CredentialStore(credsDir, TEST_CIPHER) });
      const res = await vault2.resetEmpty();
      expect(res.ok).toBe(false);
      expect(res.error).toMatch(/encrypted content/i);
      // Nothing was reset; the blob is still there and the vault still has its master.
      expect((await vault2.status()).initialized).toBe(true);
      expect(await fsp.stat(path.join(base, 'blobs', 'orphan.blob'))).toBeTruthy();
    } finally {
      await rmrf(dir);
    }
  });

  it('a failed reset leaves the vault intact', async () => {
    const dir = await tmpDir('vault');
    try {
      const base = path.join(dir, 'vault');
      const credsDir = path.join(dir, 'creds');
      const vault = new VaultStore({ baseDir: base, credentials: new CredentialStore(credsDir, TEST_CIPHER) });
      await vault.changePassword({ newPassword: 'password-123', confirmNewPassword: 'password-123' });
      // Make the index write fail: a directory blocks the tmp rename target.
      await fsp.mkdir(path.join(base, 'index.json.tmp'), { recursive: true });
      const res = await vault.resetEmpty();
      expect(res.ok).toBe(false);
      // The vault is fully intact: still initialized, old password still works.
      expect((await vault.status()).initialized).toBe(true);
      expect((await vault.authenticate('password-123')).ok).toBe(true);
    } finally {
      await rmrf(dir);
    }
  });

  it('reset never creates or stores a password; restart shows first-time creation', async () => {
    const dir = await tmpDir('vault');
    try {
      const base = path.join(dir, 'vault');
      const credsDir = path.join(dir, 'creds');
      const passwords = ['admin@123', 'forgotten-pass'];
      {
        const vault = new VaultStore({ baseDir: base, credentials: new CredentialStore(credsDir, TEST_CIPHER) });
        await vault.changePassword({ newPassword: 'forgotten-pass', confirmNewPassword: 'forgotten-pass' });
        expect((await vault.resetEmpty()).ok).toBe(true);
      }
      // Nothing on disk contains either password (no default, no recovery copy).
      for (const f of await walkFiles(dir)) {
        const raw = await fsp.readFile(f, 'utf8');
        for (const p of passwords) expect(raw).not.toContain(p);
      }
      // Restart still shows the first-use state.
      const vault2 = new VaultStore({ baseDir: base, credentials: new CredentialStore(credsDir, TEST_CIPHER) });
      const st = await vault2.status();
      expect(st.initialized).toBe(false);
      expect(st.enabled).toBe(false);
      expect((await vault2.tryAutoAuthenticate())).toBe(false);
    } finally {
      await rmrf(dir);
    }
  });
});

// ---------------------------------------------------------------------------
// Reset Empty Vault — operation-in-progress guard (regression).
// A `.tmp-*` dir is the on-disk "operation in progress" marker for lock
// transactions. lockOne removes it in BOTH success and failure paths; a stale
// leftover (empty, untouched for a long time) must NEVER block the reset —
// only a freshly-touched dir (a real concurrent lock) may.
// ---------------------------------------------------------------------------

describe('VaultStore — reset guard vs stale/live temp artifacts', () => {
  async function initializedEmptyVault(baseDir: string, credsDir: string, password: string): Promise<VaultStore> {
    const vault = new VaultStore({ baseDir, credentials: new CredentialStore(credsDir, TEST_CIPHER) });
    await vault.changePassword({ newPassword: password, confirmNewPassword: password });
    expect((await vault.status()).initialized).toBe(true);
    expect((await vault.status()).lockedCount).toBe(0);
    return vault;
  }

  it('stale empty temp dirs from a past operation never block the reset (regression)', async () => {
    const dir = await tmpDir('vault');
    try {
      const base = path.join(dir, 'vault');
      const credsDir = path.join(dir, 'creds');
      const vault = await initializedEmptyVault(base, credsDir, 'forgotten-pass');
      // Simulate the observed runtime: leftover .tmp-* dirs from earlier lock
      // attempts, hours old and empty.
      const stale = path.join(base, '.tmp-328adb15-9ae0-4873-b9d8-106a0bee590d');
      await fsp.mkdir(stale, { recursive: true });
      const old = new Date(Date.now() - 10 * 60 * 1000);
      await fsp.utimes(stale, old, old);
      const res = await vault.resetEmpty();
      expect(res.ok).toBe(true);
      expect((await vault.status()).initialized).toBe(false);
      // The stale dir was cleaned up rather than left behind.
      await expect(fsp.stat(stale)).rejects.toThrow();
    } finally {
      await rmrf(dir);
    }
  });

  it('a freshly-created temp dir (real concurrent lock) still blocks the reset', async () => {
    const dir = await tmpDir('vault');
    try {
      const base = path.join(dir, 'vault');
      const credsDir = path.join(dir, 'creds');
      const vault = await initializedEmptyVault(base, credsDir, 'password-123');
      // Freshly created = a lock could genuinely be running.
      const live = path.join(base, '.tmp-4f1e11e0-6ca6-48ec-a774-c25e94514953');
      await fsp.mkdir(live, { recursive: true });
      const res = await vault.resetEmpty();
      expect(res.ok).toBe(false);
      expect(res.error).toBe('Cannot reset: a vault operation is in progress. Try again.');
      // Nothing changed and the guard artifact is still there.
      expect((await vault.status()).initialized).toBe(true);
      expect(await fsp.stat(live)).toBeTruthy();
      expect((await vault.authenticate('password-123')).ok).toBe(true);
    } finally {
      await rmrf(dir);
    }
  });

  it('status / settings refreshes never leave the vault marked in-progress', async () => {
    const dir = await tmpDir('vault');
    try {
      const base = path.join(dir, 'vault');
      const credsDir = path.join(dir, 'creds');
      const vault = await initializedEmptyVault(base, credsDir, 'password-123');
      // Exactly what the UI does before opening the reset confirmation.
      await vault.status();
      await vault.list();
      await vault.getSettings();
      await vault.saveSettings({ sessionTimeoutMinutes: 5 });
      const res = await vault.resetEmpty();
      expect(res.ok).toBe(true);
      expect((await vault.status()).initialized).toBe(false);
    } finally {
      await rmrf(dir);
    }
  });

  it('a successful previous lock/unlock cycle releases its artifacts', async () => {
    const dir = await tmpDir('vault');
    try {
      const base = path.join(dir, 'vault');
      const credsDir = path.join(dir, 'creds');
      const src = await seedFile(path.join(dir, 'docs'), 'a.txt', 'x');
      const vault = new VaultStore({ baseDir: base, credentials: new CredentialStore(credsDir, TEST_CIPHER) });
      await vault.lock({ paths: [src], password: 'password-123', requireAuthAfterRestart: true });
      await vault.unlock({ ids: [], password: 'password-123' });
      // No leftover .tmp-* dirs → the reset proceeds.
      expect((await fsp.readdir(base)).filter((n) => n.startsWith('.tmp-'))).toHaveLength(0);
      const res = await vault.resetEmpty();
      expect(res.ok).toBe(true);
      expect((await vault.status()).initialized).toBe(false);
    } finally {
      await rmrf(dir);
    }
  });

  it('a FAILED lock releases its artifacts and does not block the reset', async () => {
    const dir = await tmpDir('vault');
    try {
      const base = path.join(dir, 'vault');
      const credsDir = path.join(dir, 'creds');
      const good = await seedFile(path.join(dir, 'docs'), 'good.txt', 'good');
      const missing = path.join(dir, 'docs', 'missing.txt');
      const vault = new VaultStore({ baseDir: base, credentials: new CredentialStore(credsDir, TEST_CIPHER) });
      const res = await vault.lock({ paths: [good, missing], password: 'password-123', requireAuthAfterRestart: true });
      expect(res.ok).toBe(false); // the missing file fails honestly
      expect(res.data?.succeeded).toHaveLength(1);
      // No leftover .tmp-* dirs despite the failure.
      expect((await fsp.readdir(base)).filter((n) => n.startsWith('.tmp-'))).toHaveLength(0);
      // Unlock the item that did lock, then the empty vault can be reset.
      await vault.unlock({ ids: [], password: 'password-123' });
      const reset = await vault.resetEmpty();
      expect(reset.ok).toBe(true);
      expect((await vault.status()).initialized).toBe(false);
    } finally {
      await rmrf(dir);
    }
  });

  it('resetEmpty never self-blocks through its own verification steps', async () => {
    const dir = await tmpDir('vault');
    try {
      const base = path.join(dir, 'vault');
      const credsDir = path.join(dir, 'creds');
      // An empty blobs dir + a stale .tmp-* leftover: every resetEmpty check
      // must pass and the reset must complete in one call.
      await fsp.mkdir(path.join(base, 'blobs'), { recursive: true });
      const vault = await initializedEmptyVault(base, credsDir, 'password-123');
      const stale = path.join(base, '.tmp-671213d4-8bb8-45ce-a845-9ba8276252ba');
      await fsp.mkdir(stale, { recursive: true });
      const old = new Date(Date.now() - 60 * 60 * 1000);
      await fsp.utimes(stale, old, old);
      const res = await vault.resetEmpty();
      expect(res.ok).toBe(true);
      expect((await vault.status()).initialized).toBe(false);
      expect((await vault.status()).lockedCount).toBe(0);
    } finally {
      await rmrf(dir);
    }
  });
});

describe('vault guard — agent cannot bypass the lock', () => {
  it('extracts path-shaped args from tool calls', () => {
    expect(pathArgsFrom({ path: 'D:\\x.txt' })).toEqual(['D:\\x.txt']);
    expect(pathArgsFrom({ paths: ['a', 'b'] })).toEqual(['a', 'b']);
    expect(pathArgsFrom({ sources: ['a'], rootDir: 'r', destinationDir: 'd' })).toEqual(['a', 'r', 'd']);
    expect(pathArgsFrom({ name: 'not-a-path' })).toEqual([]);
    expect(pathArgsFrom({})).toEqual([]);
  });
});
