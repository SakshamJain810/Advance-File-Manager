import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { thumbnailDataUrl, isThumbnailable, thumbnailableExtension } from '../src/main/thumbnails';

// 1x1 transparent PNG — real image bytes.
const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

let tmp: string;

beforeEach(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'afm-thumb-'));
});

afterEach(async () => {
  await fsp.rm(tmp, { recursive: true, force: true });
});

function p(...parts: string[]): string {
  return path.join(tmp, ...parts);
}

describe('thumbnail extension detection', () => {
  it('recognizes raster image extensions only', () => {
    expect(thumbnailableExtension('png')).toBe(true);
    expect(thumbnailableExtension('.PNG')).toBe(true);
    expect(thumbnailableExtension('jpeg')).toBe(true);
    expect(thumbnailableExtension('webp')).toBe(true);
    expect(thumbnailableExtension('pdf')).toBe(false);
    expect(thumbnailableExtension('mp4')).toBe(false);
    expect(thumbnailableExtension('svg')).toBe(false); // scriptable — excluded
    expect(thumbnailableExtension('txt')).toBe(false);
  });

  it('detects by filename', () => {
    expect(isThumbnailable('photo.png')).toBe(true);
    expect(isThumbnailable('photo.PNG')).toBe(true);
    expect(isThumbnailable('notes.txt')).toBe(false);
    expect(isThumbnailable('noextension')).toBe(false);
  });
});

describe('thumbnailDataUrl', () => {
  it('returns a real data URL for a PNG image', async () => {
    const img = p('img.png');
    await fsp.writeFile(img, PNG_BYTES);
    const res = await thumbnailDataUrl(img);
    expect(res).not.toBeNull();
    expect(res?.dataUrl.startsWith('data:image/png;base64,')).toBe(true);
  });

  it('returns null for non-image files (honest fallback)', async () => {
    const txt = p('notes.txt');
    await fsp.writeFile(txt, 'hello');
    expect(await thumbnailDataUrl(txt)).toBeNull();
  });

  it('returns null for missing paths without throwing', async () => {
    expect(await thumbnailDataUrl(p('missing.png'))).toBeNull();
  });

  it('returns null for directories', async () => {
    const dir = p('folder');
    await fsp.mkdir(dir);
    expect(await thumbnailDataUrl(dir)).toBeNull();
  });

  it('serves a cache hit after the first read', async () => {
    const img = p('cached.png');
    await fsp.writeFile(img, PNG_BYTES);
    const first = await thumbnailDataUrl(img);
    const second = await thumbnailDataUrl(img);
    expect(first?.dataUrl).toBe(second?.dataUrl);
  });
});
