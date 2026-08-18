import { promises as fsp, createReadStream } from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import type { FileProperties, OperationResult } from '../shared/types';
import { ok, fail } from './fileOps';
import { readFileMetadata } from './winIntegration';

// ---------------------------------------------------------------------------
// Real file information + hashing (main process only).
// Hashing streams the file through node:crypto — it never blocks the renderer
// and never loads the whole file into memory. All values are real OS data.
// ---------------------------------------------------------------------------

const MAX_ITEM_COUNT_SCAN = 5000;
const MAX_PROPERTIES_HASH_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB cap for auto-hash

export async function getFileProperties(p: string): Promise<OperationResult<FileProperties>> {
  try {
    const st = await fsp.stat(p);
    const name = path.basename(p);
    const dot = name.lastIndexOf('.');
    const extension = st.isDirectory() ? '' : dot > 0 ? name.slice(dot + 1).toLowerCase() : '';

    const meta = await readFileMetadata(p);
    const attributes = meta?.attributes ?? [];

    let readable = false;
    let writable = false;
    try {
      await fsp.access(p, 4 /* R_OK */);
      readable = true;
    } catch {
      readable = false;
    }
    try {
      await fsp.access(p, 2 /* W_OK */);
      writable = true;
    } catch {
      writable = false;
    }

    let itemCount: number | null = null;
    let itemScanTruncated = false;
    if (st.isDirectory()) {
      let count = 0;
      try {
        const walk = async (dir: string): Promise<boolean> => {
          const names = await fsp.readdir(dir);
          for (const n of names) {
            if (count >= MAX_ITEM_COUNT_SCAN) {
              itemScanTruncated = true;
              return false;
            }
            count += 1;
            const full = path.join(dir, n);
            try {
              if ((await fsp.stat(full)).isDirectory()) {
                if (!(await walk(full))) return false;
              }
            } catch {
              // unreadable sub-entry: count it, don't descend
            }
          }
          return true;
        };
        await walk(p);
        itemCount = count;
      } catch {
        itemCount = null;
      }
    }

    const props: FileProperties = {
      path: p,
      name,
      kind: st.isDirectory() ? 'directory' : 'file',
      size: st.size,
      extension,
      created: st.birthtimeMs && st.birthtimeMs > 0 ? st.birthtimeMs : null,
      modified: st.mtimeMs && st.mtimeMs > 0 ? st.mtimeMs : null,
      accessed: st.atimeMs && st.atimeMs > 0 ? st.atimeMs : null,
      attributes,
      owner: meta?.owner ?? null,
      readable,
      writable,
      itemCount,
      itemScanTruncated
    };
    return ok(props);
  } catch (err) {
    return fail(err);
  }
}

/**
 * Streamed SHA-256 hash of a file. Deterministic, real, capped so enormous
 * files report a clear limit instead of running forever.
 */
export async function hashFileSha256(p: string): Promise<OperationResult<string>> {
  try {
    const st = await fsp.stat(p);
    if (st.isDirectory()) return { ok: false, error: 'Hashing applies to files, not folders.' };
    if (st.size > MAX_PROPERTIES_HASH_BYTES) {
      return { ok: false, error: 'File is larger than the 2 GB hashing limit.' };
    }
    const hash = createHash('sha256');
    await new Promise<void>((resolve, reject) => {
      const stream = createReadStream(p);
      stream.on('data', (chunk) => hash.update(chunk as Buffer));
      stream.on('error', reject);
      stream.on('end', () => resolve());
    });
    return ok(hash.digest('hex'));
  } catch (err) {
    return fail(err);
  }
}
