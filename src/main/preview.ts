import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import type { OperationResult, PreviewData } from '../shared/types';
import { ok, fail } from './fileOps';

const MAX_TEXT_PREVIEW_BYTES = 256 * 1024; // 256 KB cap for text previews
const MAX_IMAGE_PREVIEW_BYTES = 8 * 1024 * 1024; // 8 MB cap for images

const TEXT_EXTS = new Set([
  'txt', 'md', 'markdown', 'json', 'csv', 'tsv', 'log', 'xml', 'yaml', 'yml',
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'py', 'java', 'c', 'h', 'cpp', 'hpp',
  'cs', 'go', 'rs', 'rb', 'php', 'html', 'htm', 'css', 'scss', 'less', 'sql',
  'ini', 'cfg', 'conf', 'toml', 'env', 'sh', 'bat', 'ps1'
]);

const IMAGE_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  bmp: 'image/bmp',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  ico: 'image/x-icon'
};

function extOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

export async function readPreview(p: string): Promise<OperationResult<PreviewData>> {
  try {
    const st = await fsp.stat(p);
    const base: Omit<PreviewData, 'previewKind'> = {
      path: p,
      name: path.basename(p),
      kind: st.isDirectory() ? 'directory' : 'file',
      size: st.size,
      modified: st.mtimeMs
    };
    if (st.isDirectory()) {
      return ok({ ...base, previewKind: 'none', unsupportedReason: 'Folder' });
    }
    const ext = extOf(base.name);
    if (IMAGE_MIME[ext]) {
      if (st.size > MAX_IMAGE_PREVIEW_BYTES) {
        return ok({ ...base, previewKind: 'none', unsupportedReason: 'Image too large to preview' });
      }
      const buf = await fsp.readFile(p);
      const dataUrl = `data:${IMAGE_MIME[ext]};base64,${buf.toString('base64')}`;
      return ok({ ...base, previewKind: 'image', dataUrl });
    }
    if (TEXT_EXTS.has(ext) || st.size === 0) {
      const fh = await fsp.open(p, 'r');
      try {
        const len = Math.min(st.size, MAX_TEXT_PREVIEW_BYTES);
        const buf = Buffer.alloc(len);
        await fh.read(buf, 0, len, 0);
        // Detect likely binary by NUL byte in the first chunk.
        if (buf.includes(0)) {
          return ok({ ...base, previewKind: 'none', unsupportedReason: 'Binary file' });
        }
        return ok({
          ...base,
          previewKind: 'text',
          text: buf.toString('utf8'),
          truncated: st.size > MAX_TEXT_PREVIEW_BYTES
        });
      } finally {
        await fh.close();
      }
    }
    return ok({ ...base, previewKind: 'none', unsupportedReason: 'No preview available for this file type' });
  } catch (err) {
    return fail(err);
  }
}
