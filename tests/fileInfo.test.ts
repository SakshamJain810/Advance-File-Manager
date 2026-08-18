import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { getFileProperties } from '../src/main/fileInfo';

let tmp: string;

beforeEach(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'afm-info-'));
});

afterEach(async () => {
  await fsp.rm(tmp, { recursive: true, force: true });
});

function p(...parts: string[]): string {
  return path.join(tmp, ...parts);
}

describe('getFileProperties', () => {
  it('reports real file metadata', async () => {
    const file = p('report.pdf');
    await fsp.writeFile(file, 'content');
    const res = await getFileProperties(file);
    expect(res.ok).toBe(true);
    const props = res.data!;
    expect(props.name).toBe('report.pdf');
    expect(props.kind).toBe('file');
    expect(props.size).toBe(7);
    expect(props.extension).toBe('pdf');
    expect(props.created).toBeTypeOf('number');
    expect(props.modified).toBeTypeOf('number');
    expect(typeof props.readable).toBe('boolean');
    expect(typeof props.writable).toBe('boolean');
    expect(props.itemCount).toBeNull();
  });

  it('reports folder properties with a real item count', async () => {
    const dir = p('folder');
    await fsp.mkdir(dir);
    await fsp.writeFile(path.join(dir, 'a.txt'), 'a');
    await fsp.mkdir(path.join(dir, 'sub'));
    await fsp.writeFile(path.join(dir, 'sub', 'b.txt'), 'b');
    const res = await getFileProperties(dir);
    expect(res.ok).toBe(true);
    const props = res.data!;
    expect(props.kind).toBe('directory');
    expect(props.extension).toBe('');
    expect(props.itemCount).toBe(3); // a.txt, sub, b.txt
    expect(props.itemScanTruncated).toBe(false);
  });

  it('reports a missing path honestly', async () => {
    const res = await getFileProperties(p('missing.txt'));
    expect(res.ok).toBe(false);
  });
});
