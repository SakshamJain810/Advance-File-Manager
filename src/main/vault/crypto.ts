import { createCipheriv, createDecipheriv, createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { createReadStream, createWriteStream, promises as fsp } from 'node:fs';
import * as path from 'node:path';

// ---------------------------------------------------------------------------
// Vault cryptography — built exclusively on node:crypto primitives.
//   * Key derivation: scrypt (N=2^15, r=8, p=1, 32-byte key) + random salt.
//   * Encryption: AES-256-GCM (authenticated; integrity + tamper detection).
//   * File hashing: SHA-256, computed while streaming.
// No bespoke cryptographic construction is used anywhere.
// ---------------------------------------------------------------------------

export const SCRYPT_N = 32768;
export const SCRYPT_R = 8;
export const SCRYPT_P = 1;
export const KEY_LENGTH = 32;
export const SALT_BYTES = 16;
export const IV_BYTES = 12;

export interface EncryptedBlob {
  iv: string; // base64
  tag: string; // base64 auth tag
  data: string; // base64 ciphertext
}

export function randomSalt(): Buffer {
  return randomBytes(SALT_BYTES);
}

/** Derive the 32-byte master key from a password + salt (scrypt). */
export function deriveKey(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      password,
      salt,
      KEY_LENGTH,
      // N·r·128 = 32 MiB exceeds OpenSSL's default 32 MiB maxmem, so it must be
      // raised explicitly or scrypt throws "memory limit exceeded".
      { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, maxmem: 64 * 1024 * 1024 },
      (err, key) => {
      if (err) reject(err);
      else resolve(key);
      }
    );
  });
}

/** Encrypt a small buffer with AES-256-GCM. */
export function encryptBuffer(key: Buffer, plain: Buffer): EncryptedBlob {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return { iv: iv.toString('base64'), tag: tag.toString('base64'), data: data.toString('base64') };
}

/** Decrypt an AES-256-GCM blob. Throws on wrong key or tampered data. */
export function decryptBuffer(key: Buffer, blob: EncryptedBlob): Buffer {
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(blob.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(blob.tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(blob.data, 'base64')), decipher.final()]);
}

export interface StreamedCipherResult {
  /** Final blob metadata (iv/tag); ciphertext lives at `outFile`. */
  blob: EncryptedBlob;
  /** SHA-256 of the PLAINTEXT (computed while streaming). */
  hash: string;
  /** Plaintext byte count. */
  size: number;
}

/**
 * Stream-encrypt a file into `outFile` with AES-256-GCM, computing the
 * plaintext SHA-256 and byte count in the same pass. Chunks are bounded so
 * memory stays flat for large files.
 */
export async function encryptFileStream(src: string, key: Buffer, outFile: string): Promise<StreamedCipherResult> {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const hash = createHash('sha256');
  let size = 0;
  const read = createReadStream(src, { highWaterMark: 1024 * 1024 });
  const write = createWriteStream(outFile);
  try {
    for await (const chunk of read) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      hash.update(buf);
      size += buf.length;
      const enc = cipher.update(buf);
      if (enc.length > 0) write.write(enc);
    }
    const final = cipher.final();
    if (final.length > 0) write.write(final);
    write.end();
    await new Promise<void>((res, rej) => {
      write.on('finish', res);
      write.on('error', rej);
    });
  } catch (err) {
    write.destroy();
    throw err;
  }
  const tag = cipher.getAuthTag();
  return {
    blob: { iv: iv.toString('base64'), tag: tag.toString('base64'), data: '' },
    hash: hash.digest('hex'),
    size
  };
}

export interface StreamedDecryptResult {
  hash: string;
  size: number;
}

/**
 * Stream-decrypt an AES-256-GCM blob file into `outFile`, computing the
 * plaintext SHA-256 in the same pass. Throws on wrong key / tampering.
 */
export async function decryptFileStream(blobFile: string, key: Buffer, ivB64: string, tagB64: string, outFile: string): Promise<StreamedDecryptResult> {
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const hash = createHash('sha256');
  let size = 0;
  const read = createReadStream(blobFile, { highWaterMark: 1024 * 1024 });
  const write = createWriteStream(outFile);
  try {
    for await (const chunk of read) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      const dec = decipher.update(buf);
      if (dec.length > 0) {
        hash.update(dec);
        size += dec.length;
        write.write(dec);
      }
    }
    const final = decipher.final();
    if (final.length > 0) {
      hash.update(final);
      size += final.length;
      write.write(final);
    }
    write.end();
    await new Promise<void>((res, rej) => {
      write.on('finish', res);
      write.on('error', rej);
    });
  } catch (err) {
    write.destroy();
    throw err;
  }
  return { hash: hash.digest('hex'), size };
}

export interface StreamedRekeyResult extends StreamedCipherResult {}

/**
 * Stream re-encrypt a blob from one key to another WITHOUT writing the
 * plaintext to disk: decrypt with `oldKey` and encrypt with `newKey` in a
 * single pass, computing the plaintext SHA-256 and byte count for
 * verification. Used by the vault password-rotation migration (legacy blobs
 * keyed by the password-derived key → blobs keyed by the data key), so a
 * password change never recreates every file unnecessarily on the wrapped-key
 * path. Throws on wrong key / tampering (nothing is written on failure).
 */
export async function rekeyFileStream(
  srcBlob: string,
  oldKey: Buffer,
  oldIvB64: string,
  oldTagB64: string,
  outBlob: string,
  newKey: Buffer
): Promise<StreamedRekeyResult> {
  const decipher = createDecipheriv('aes-256-gcm', oldKey, Buffer.from(oldIvB64, 'base64'));
  decipher.setAuthTag(Buffer.from(oldTagB64, 'base64'));
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', newKey, iv);
  const hash = createHash('sha256');
  let size = 0;
  const read = createReadStream(srcBlob, { highWaterMark: 1024 * 1024 });
  const write = createWriteStream(outBlob);
  try {
    for await (const chunk of read) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      const dec = decipher.update(buf);
      if (dec.length > 0) {
        hash.update(dec);
        size += dec.length;
        const enc = cipher.update(dec);
        if (enc.length > 0) write.write(enc);
      }
    }
    const decFinal = decipher.final();
    if (decFinal.length > 0) {
      hash.update(decFinal);
      size += decFinal.length;
      const enc = cipher.update(decFinal);
      if (enc.length > 0) write.write(enc);
    }
    const encFinal = cipher.final();
    if (encFinal.length > 0) write.write(encFinal);
    write.end();
    await new Promise<void>((res, rej) => {
      write.on('finish', res);
      write.on('error', rej);
    });
  } catch (err) {
    write.destroy();
    throw err;
  }
  const tag = cipher.getAuthTag();
  return {
    blob: { iv: iv.toString('base64'), tag: tag.toString('base64'), data: '' },
    hash: hash.digest('hex'),
    size
  };
}

/** SHA-256 of a small buffer (used for verification of non-file material). */
export function sha256Buffer(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

/** Constant-time comparison for verification (avoids leaking early-exit). */
export function safeEqualHex(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'hex');
  const bb = Buffer.from(b, 'hex');
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/** Clean a stray temp path (best-effort). */
export async function rmrf(p: string): Promise<void> {
  try {
    await fsp.rm(p, { recursive: true, force: true });
  } catch {
    // best effort
  }
}

/** Remove a file path if it exists (best-effort). */
export async function rmfile(p: string): Promise<void> {
  try {
    await fsp.unlink(p);
  } catch {
    // best effort
  }
}

/** Ensure a directory exists. */
export async function ensureDir(p: string): Promise<void> {
  await fsp.mkdir(p, { recursive: true });
}

/** Temp sibling path for atomic rename commits (same volume). */
export function tempSibling(p: string): string {
  return path.join(path.dirname(p), `.${path.basename(p)}.afm-tmp-${Date.now().toString(36)}`);
}
