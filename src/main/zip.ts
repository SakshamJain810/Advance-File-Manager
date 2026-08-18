import { promises as fsp, createReadStream } from 'node:fs';
import * as path from 'node:path';
import { createDeflateRaw, inflateRawSync } from 'node:zlib';
import { Transform as StreamTransform } from 'node:stream';
import type { OperationResult } from '../shared/types';

// ---------------------------------------------------------------------------
// Pure-Node ZIP archive support (no third-party dependencies).
//
// Creation writes a standard ZIP (local headers + central directory + EOCD)
// with DEFLATE entries and real CRC32 values. Extraction validates CRC32 and
// REJECTS path traversal (.. segments, absolute paths, drive letters) — an
// archive can never write outside the chosen destination. Symlink entries are
// skipped, not materialized. Anything the implementation cannot handle
// honestly (zip64, unsupported compression methods, >1.5 GB entries) errors
// or skips with a clear note instead of pretending to succeed.
// ---------------------------------------------------------------------------

const LOCAL_SIG = 0x04034b50;
const CENTRAL_SIG = 0x02014b50;
const EOCD_SIG = 0x06054b50;
const FLAG_UTF8 = 0x0800;
const METHOD_STORE = 0;
const METHOD_DEFLATE = 8;

const MAX_ZIP64_GUARD = 0xffffffff;
const MAX_ENTRY_BYTES = 1536 * 1024 * 1024; // 1.5 GB per entry

const WINDOWS_RESERVED_NAMES = new Set([
  'CON', 'PRN', 'AUX', 'NUL',
  'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
  'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9'
]);

function isWindowsReservedName(segment: string): boolean {
  const base = segment.split('.')[0].toUpperCase();
  return WINDOWS_RESERVED_NAMES.has(base);
}

let crcTable: Uint32Array | null = null;
function crc32(buf: Buffer, seed = 0): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let i = 0; i < 256; i += 1) {
      let c = i;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[i] = c >>> 0;
    }
  }
  let crc = (seed ^ 0xffffffff) >>> 0;
  for (let i = 0; i < buf.length; i += 1) {
    crc = (crcTable[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8)) >>> 0;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** CRC-accumulating transform used while streaming file bytes. */
class CrcTransform extends StreamTransform {
  crc = 0;
  _transform(chunk: Buffer, _enc: string, cb: () => void): void {
    this.crc = crc32(chunk, this.crc);
    // Pass the chunk through — without this the downstream deflater sees
    // nothing and the archive would be empty/corrupt.
    this.push(chunk);
    cb();
  }
}

function dosDateTime(ms: number): { time: number; date: number } {
  const d = new Date(ms);
  const year = Math.max(1980, d.getFullYear());
  const date = ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  return { time, date };
}

/**
 * Strict archive-entry name validation (path traversal protection).
 * Rejects absolute paths, drive letters, '..' segments, empty segments and
 * Windows-invalid characters. A single trailing slash marks a directory
 * entry and is allowed ("folder/"); interior empty segments are not.
 */
export function isSafeArchiveName(name: string): boolean {
  if (!name || name.length === 0) return false;
  const norm = name.replace(/\\/g, '/');
  if (norm.startsWith('/') || /^[a-z]:/i.test(norm)) return false;
  if (norm === '/') return false;
  const parts = norm.split('/');
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    const isFinalSegment = i === parts.length - 1;
    // Directory entries end with exactly one '/' — the final empty segment is
    // allowed only there and only once.
    if (part === '') {
      if (isFinalSegment && name.endsWith('/')) continue;
      return false;
    }
    if (part === '..' || part === '.') return false;
    if (/[<>:"|?*\u0000-\u001f]/.test(part)) return false;
    if (isWindowsReservedName(part)) return false;
  }
  return true;
}

function okVoid(): OperationResult<void> {
  return { ok: true };
}

function failOp<T>(err: unknown): OperationResult<T> {
  return { ok: false, error: err instanceof Error ? err.message : 'ZIP operation failed.' };
}

async function exists(p: string): Promise<boolean> {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

async function isDir(p: string): Promise<boolean> {
  try {
    return (await fsp.stat(p)).isDirectory();
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Creation
// ---------------------------------------------------------------------------

export interface ZipSource {
  path: string;
  /** Path inside the archive (folders end with '/'). */
  arcName: string;
}

interface PlannedEntry {
  srcPath: string;
  arcName: string;
  isDir: boolean;
}

async function planSources(sources: ZipSource[]): Promise<OperationResult<PlannedEntry[]>> {
  const entries: PlannedEntry[] = [];
  const ancestorChain = new Set<string>();
  const walk = async (srcPath: string, arcName: string): Promise<OperationResult<void>> => {
    let real: string;
    try {
      real = await fsp.realpath(srcPath);
    } catch {
      real = srcPath;
    }
    if (ancestorChain.has(real)) return okVoid(); // junction cycle guard
    const st = await fsp.stat(srcPath);
    if (st.isDirectory()) {
      ancestorChain.add(real);
      try {
        entries.push({ srcPath, arcName: arcName.endsWith('/') ? arcName : `${arcName}/`, isDir: true });
        for (const child of await fsp.readdir(srcPath)) {
          const childArc = `${arcName.replace(/\/$/, '')}/${child}`;
          const r = await walk(path.join(srcPath, child), childArc);
          if (!r.ok) return r;
        }
        return okVoid();
      } finally {
        ancestorChain.delete(real);
      }
    }
    entries.push({ srcPath, arcName, isDir: false });
    return okVoid();
  };

  for (const s of sources) {
    try {
      const r = await walk(s.path, s.arcName);
      if (!r.ok) return { ok: false, error: r.error };
    } catch (err) {
      return failOp<PlannedEntry[]>(err);
    }
  }
  return { ok: true, data: entries };
}

/** Compress files/folders into a standard ZIP archive at `destZip`. */
export async function createZip(sources: ZipSource[], destZip: string): Promise<OperationResult<string>> {
  try {
    if (!(await isDir(path.dirname(destZip)))) {
      return { ok: false, error: 'Destination folder does not exist.' };
    }
    if (await exists(destZip)) {
      return { ok: false, error: 'Destination ZIP already exists — choose a different name.' };
    }

    const planned = await planSources(sources);
    if (!planned.ok || !planned.data) return { ok: false, error: planned.error ?? 'Could not enumerate sources.' };
    if (planned.data.length === 0) return { ok: false, error: 'Nothing to compress.' };

    const fh = await fsp.open(destZip, 'w');
    const central: Buffer[] = [];
    let offset = 0;

    try {
      for (const entry of planned.data) {
        const nameBuf = Buffer.from(entry.arcName, 'utf8');
        const mtime = entry.isDir ? Date.now() : (await fsp.stat(entry.srcPath)).mtimeMs;
        const { time, date } = dosDateTime(mtime);
        let crc = 0;
        let compSize = 0;
        let uncompSize = 0;
        let method = METHOD_DEFLATE;

        const header = Buffer.alloc(30);
        header.writeUInt32LE(LOCAL_SIG, 0);
        header.writeUInt16LE(20, 4);
        header.writeUInt16LE(FLAG_UTF8, 6);
        header.writeUInt16LE(method, 8);
        header.writeUInt16LE(time, 10);
        header.writeUInt16LE(date, 12);
        header.writeUInt32LE(0, 14); // crc placeholder
        header.writeUInt32LE(0, 18); // comp size placeholder
        header.writeUInt32LE(0, 22); // uncomp size placeholder
        header.writeUInt16LE(nameBuf.length, 26);
        header.writeUInt16LE(0, 28);

        const headerPos = offset;
        await fh.write(header, 0, 30, offset);
        offset += 30;
        await fh.write(nameBuf, 0, nameBuf.length, offset);
        offset += nameBuf.length;

        let dataPos = offset;
        if (entry.isDir) {
          method = METHOD_STORE;
        } else {
          const st = await fsp.stat(entry.srcPath);
          uncompSize = st.size;
          if (st.size > MAX_ENTRY_BYTES) {
            throw new Error(`File too large to compress: ${path.basename(entry.srcPath)} (over 1.5 GB).`);
          }
          if (st.size === 0) {
            method = METHOD_STORE;
          } else {
            const crcT = new CrcTransform();
            const deflater = createDeflateRaw({ level: 6 });
            const src = createReadStream(entry.srcPath);
            const compChunks: Buffer[] = [];
            const collect = new StreamTransform({
              transform(chunk: Buffer, _enc: string, cb: () => void) {
                compChunks.push(chunk);
                cb();
              }
            });
            await new Promise<void>((resolve, reject) => {
              src.on('error', reject);
              deflater.on('error', reject);
              collect.on('error', reject);
              collect.on('finish', () => resolve());
              src.pipe(crcT).pipe(deflater).pipe(collect);
            });
            crc = crcT.crc >>> 0;
            compSize = compChunks.reduce((a, c) => a + c.length, 0);

            if (compSize >= uncompSize) {
              // Compressing made it bigger — store the raw bytes instead.
              method = METHOD_STORE;
              compSize = uncompSize;
              const raw = await readWhole(entry.srcPath, uncompSize);
              await fh.write(raw, 0, raw.length, dataPos);
              offset += raw.length;
            } else {
              const packed = Buffer.concat(compChunks, compSize);
              await fh.write(packed, 0, compSize, dataPos);
              offset += compSize;
            }
          }
        }

        // Patch real crc + sizes into the local header.
        const patch = Buffer.alloc(12);
        patch.writeUInt32LE(crc, 0);
        patch.writeUInt32LE(compSize, 4);
        patch.writeUInt32LE(uncompSize, 8);
        await fh.write(patch, 0, 12, headerPos + 14);

        // Central directory entry.
        const cd = Buffer.alloc(46);
        cd.writeUInt32LE(CENTRAL_SIG, 0);
        cd.writeUInt16LE(0x031e, 4);
        cd.writeUInt16LE(20, 6);
        cd.writeUInt16LE(FLAG_UTF8, 8);
        cd.writeUInt16LE(method, 10);
        cd.writeUInt16LE(time, 12);
        cd.writeUInt16LE(date, 14);
        cd.writeUInt32LE(crc, 16);
        cd.writeUInt32LE(compSize, 20);
        cd.writeUInt32LE(uncompSize, 24);
        cd.writeUInt16LE(nameBuf.length, 28);
        cd.writeUInt16LE(0, 30);
        cd.writeUInt16LE(0, 32);
        cd.writeUInt16LE(0, 34);
        cd.writeUInt16LE(0, 36);
        cd.writeUInt32LE(entry.isDir ? 0x10 : 0, 38);
        cd.writeUInt32LE(headerPos, 42);
        central.push(cd, nameBuf);
        void dataPos;
      }

      const cdStart = offset;
      let cdSize = 0;
      for (const buf of central) {
        await fh.write(buf, 0, buf.length, offset);
        offset += buf.length;
        cdSize += buf.length;
      }

      const entryCount = central.length / 2;
      if (entryCount > 0xffff || cdSize > MAX_ZIP64_GUARD || cdStart > MAX_ZIP64_GUARD) {
        return { ok: false, error: 'Archive exceeds the ZIP64 limit — not supported.' };
      }

      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(EOCD_SIG, 0);
      eocd.writeUInt16LE(0, 4);
      eocd.writeUInt16LE(0, 6);
      eocd.writeUInt16LE(entryCount, 8);
      eocd.writeUInt16LE(entryCount, 10);
      eocd.writeUInt32LE(cdSize, 12);
      eocd.writeUInt32LE(cdStart, 16);
      eocd.writeUInt16LE(0, 20);
      await fh.write(eocd, 0, 22, offset);
    } finally {
      await fh.close();
    }
    return { ok: true, data: destZip };
  } catch (err) {
    // Never leave a half-written archive behind.
    try {
      await fsp.rm(destZip, { force: true });
    } catch {
      // ignore cleanup failure
    }
    return failOp(err);
  }
}

async function readWhole(p: string, size: number): Promise<Buffer> {
  const fh = await fsp.open(p, 'r');
  try {
    const buf = Buffer.alloc(size);
    await fh.read(buf, 0, size, 0);
    return buf;
  } finally {
    await fh.close();
  }
}

// ---------------------------------------------------------------------------
// Extraction
// ---------------------------------------------------------------------------

interface CdEntry {
  name: string;
  method: number;
  crc: number;
  compSize: number;
  uncompSize: number;
  flags: number;
  localOffset: number;
  isDir: boolean;
}

function parseEocd(buf: Buffer): { cdOffset: number; cdSize: number; count: number } | null {
  for (let i = buf.length - 22; i >= 0; i -= 1) {
    if (buf.readUInt32LE(i) === EOCD_SIG) {
      const count = buf.readUInt16LE(i + 10);
      const cdSize = buf.readUInt32LE(i + 12);
      const cdOffset = buf.readUInt32LE(i + 16);
      if (cdSize >= MAX_ZIP64_GUARD || cdOffset >= MAX_ZIP64_GUARD) return null; // zip64
      return { cdOffset, cdSize, count };
    }
  }
  return null;
}

function parseCentralDirectory(buf: Buffer, count: number): CdEntry[] {
  const entries: CdEntry[] = [];
  let pos = 0;
  for (let i = 0; i < count; i += 1) {
    if (buf.readUInt32LE(pos) !== CENTRAL_SIG) break;
    const flags = buf.readUInt16LE(pos + 8);
    const method = buf.readUInt16LE(pos + 10);
    const crc = buf.readUInt32LE(pos + 16);
    const compSize = buf.readUInt32LE(pos + 20);
    const uncompSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOffset = buf.readUInt32LE(pos + 42);
    const nameBuf = buf.subarray(pos + 46, pos + 46 + nameLen);
    const name = (flags & FLAG_UTF8) !== 0 ? nameBuf.toString('utf8') : nameBuf.toString('latin1');
    entries.push({ name, method, crc, compSize, uncompSize, flags, localOffset, isDir: name.endsWith('/') });
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

type FileHandle = Awaited<ReturnType<typeof fsp.open>>;

async function readRegion(fh: FileHandle, start: number, len: number): Promise<Buffer> {
  const buf = Buffer.alloc(len);
  if (len <= 0) return buf;
  await fh.read(buf, 0, len, start);
  return buf;
}

/** Extract a ZIP into `destDir` with strict path-traversal protection. */
export async function extractZip(
  zipPath: string,
  destDir: string
): Promise<OperationResult<{ extracted: number; skipped: string[] }>> {
  try {
    if (!(await isDir(destDir))) return { ok: false, error: 'Destination folder does not exist.' };
    const st = await fsp.stat(zipPath);
    if (st.size > 4 * 1024 * 1024 * 1024) return { ok: false, error: 'Archive is too large for the ZIP reader.' };

    const fh = await fsp.open(zipPath, 'r');
    try {
      const tailLen = Math.min(st.size, 65557);
      const tail = Buffer.alloc(tailLen);
      await fh.read(tail, 0, tailLen, st.size - tailLen);
      const eocd = parseEocd(tail);
      if (!eocd) return { ok: false, error: 'Not a valid ZIP archive (or uses unsupported ZIP64).' };

      const cd = Buffer.alloc(eocd.cdSize);
      await fh.read(cd, 0, eocd.cdSize, eocd.cdOffset);
      const entries = parseCentralDirectory(cd, eocd.count);
      if (entries.length === 0) return { ok: false, error: 'ZIP archive has no entries.' };

      let extracted = 0;
      const skipped: string[] = [];

      for (const entry of entries) {
        if (!isSafeArchiveName(entry.name)) {
          skipped.push(`unsafe path: ${entry.name}`);
          continue;
        }
        const segments = entry.name.split('/').filter((s) => s.length > 0);
        const outPath = path.join(destDir, ...segments);
        const rel = path.relative(destDir, outPath);
        if (rel.startsWith('..') || path.isAbsolute(rel)) {
          skipped.push(`unsafe path: ${entry.name}`);
          continue;
        }

        if (entry.isDir) {
          await fsp.mkdir(outPath, { recursive: true });
          continue;
        }
        if (entry.method !== METHOD_STORE && entry.method !== METHOD_DEFLATE) {
          skipped.push(`unsupported compression: ${entry.name}`);
          continue;
        }
        if (entry.compSize > MAX_ENTRY_BYTES || entry.uncompSize > MAX_ENTRY_BYTES) {
          skipped.push(`entry too large: ${entry.name}`);
          continue;
        }

        // Locate the file data via the local header (extra field length varies).
        const lh = Buffer.alloc(30);
        await fh.read(lh, 0, 30, entry.localOffset);
        if (lh.readUInt32LE(0) !== LOCAL_SIG) {
          skipped.push(`corrupt local header: ${entry.name}`);
          continue;
        }
        const nameLen = lh.readUInt16LE(26);
        const extraLen = lh.readUInt16LE(28);
        const dataStart = entry.localOffset + 30 + nameLen + extraLen;

        const raw = await readRegion(fh, dataStart, entry.compSize);
        const data = entry.method === METHOD_DEFLATE ? inflateRawSyncSafe(raw) : raw;
        if (data === null) {
          skipped.push(`corrupt deflate stream: ${entry.name}`);
          continue;
        }
        if (crc32(data) !== entry.crc) {
          skipped.push(`checksum mismatch: ${entry.name}`);
          continue;
        }
        await fsp.mkdir(path.dirname(outPath), { recursive: true });
        await fsp.writeFile(outPath, data);
        extracted += 1;
      }

      return { ok: true, data: { extracted, skipped } };
    } finally {
      await fh.close();
    }
  } catch (err) {
    return failOp(err);
  }
}

function inflateRawSyncSafe(buf: Buffer): Buffer | null {
  try {
    return inflateRawSync(buf);
  } catch {
    return null;
  }
}
