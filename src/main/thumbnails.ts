import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { RASTER_IMAGE_EXTS } from '../shared/fileCategories';

// ---------------------------------------------------------------------------
// Real image thumbnails (main process only).
//
// Only raster image formats browsers can render as data URLs get a thumbnail;
// video/PDF would need native decoders that are not present, so those entries
// honestly fall back to their type icon — no fabricated previews. Thumbnails
// are read in the main process (the renderer never blocks) and cached by
// path+mtime so repeated scrolling and refreshes are cheap. The cache has a
// hard entry cap so a long session cannot grow memory without bound.
// ---------------------------------------------------------------------------

const MAX_THUMBNAIL_BYTES = 4 * 1024 * 1024; // 4 MB per image
const CACHE_MAX_ENTRIES = 512;

const THUMBNAIL_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  bmp: 'image/bmp',
  webp: 'image/webp',
  ico: 'image/x-icon'
};

// Guard: the MIME map above is the renderer-side extension list; anything not
// listed has no renderable thumbnail and must return null, never a guess.
for (const ext of RASTER_IMAGE_EXTS) {
  if (!THUMBNAIL_MIME[ext]) throw new Error(`Thumbnail MIME missing for ${ext}`);
}

/** Extensions (without dot) that can produce a real thumbnail. */
export function thumbnailableExtension(ext: string): boolean {
  return Object.prototype.hasOwnProperty.call(THUMBNAIL_MIME, ext.trim().toLowerCase().replace(/^\./, ''));
}

/** True when the file's name ends in a raster image extension. */
export function isThumbnailable(p: string): boolean {
  const name = path.basename(p);
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return false;
  return thumbnailableExtension(name.slice(dot + 1));
}

interface CacheEntry {
  at: number;
  mtimeMs: number;
  size: number;
  dataUrl: string;
}

const cache = new Map<string, CacheEntry>();

/**
 * Return a data-URL thumbnail for a raster image, or null when the file is
 * not an image, too large, missing, or unreadable. Never throws.
 */
export async function thumbnailDataUrl(p: string): Promise<{ dataUrl: string } | null> {
  try {
    if (!isThumbnailable(p)) return null;
    const st = await fsp.stat(p);
    if (!st.isFile()) return null;
    if (st.size > MAX_THUMBNAIL_BYTES) return null;

    const key = p.toLowerCase();
    const cached = cache.get(key);
    if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
      return { dataUrl: cached.dataUrl };
    }

    const buf = await fsp.readFile(p);
    const dot = p.lastIndexOf('.');
    const ext = dot > 0 ? p.slice(dot + 1).toLowerCase() : '';
    const mime = THUMBNAIL_MIME[ext];
    if (!mime) return null;
    const dataUrl = `data:${mime};base64,${buf.toString('base64')}`;

    // Cap the cache: evict stale entries, then the oldest remaining ones.
    if (cache.size >= CACHE_MAX_ENTRIES) {
      for (const [k, v] of cache) {
        if (Date.now() - v.at > 60_000) cache.delete(k);
      }
      let overflow = cache.size - CACHE_MAX_ENTRIES + 1;
      for (const k of cache.keys()) {
        if (overflow <= 0) break;
        cache.delete(k);
        overflow -= 1;
      }
    }
    cache.set(key, { at: Date.now(), mtimeMs: st.mtimeMs, size: st.size, dataUrl });
    return { dataUrl };
  } catch {
    return null;
  }
}
