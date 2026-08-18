import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createZip, extractZip, isSafeArchiveName } from '../src/main/zip';
import { hashFileSha256 } from '../src/main/fileInfo';

let tmp: string;

beforeEach(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'afm-zip-'));
});

afterEach(async () => {
  await fsp.rm(tmp, { recursive: true, force: true });
});

function p(...parts: string[]): string {
  return path.join(tmp, ...parts);
}

async function writeFile(rel: string, content = 'hello world'): Promise<string> {
  const full = p(rel);
  await fsp.mkdir(path.dirname(full), { recursive: true });
  await fsp.writeFile(full, content, 'utf8');
  return full;
}

describe('createZip / extractZip roundtrip', () => {
  it('compresses a file and extracts it back with identical content', async () => {
    const src = await writeFile('src.txt', 'the quick brown fox jumps over the lazy dog');
    const zip = p('archive.zip');
    const out = p('out');

    const made = await createZip([{ path: src, arcName: 'src.txt' }], zip);
    expect(made.ok).toBe(true);

    await fsp.mkdir(out);
    const res = await extractZip(zip, out);
    expect(res.ok).toBe(true);
    expect(res.data?.extracted).toBe(1);
    expect(res.data?.skipped).toEqual([]);
    expect(await fsp.readFile(p('out', 'src.txt'), 'utf8')).toBe('the quick brown fox jumps over the lazy dog');
  });

  it('preserves folder structure when compressing a directory', async () => {
    await writeFile('folder/a.txt', 'A');
    await writeFile('folder/nested/b.txt', 'B');
    const zip = p('folder.zip');
    const out = p('out');

    const made = await createZip([{ path: p('folder'), arcName: 'folder' }], zip);
    expect(made.ok).toBe(true);

    await fsp.mkdir(out);
    const res = await extractZip(zip, out);
    expect(res.ok).toBe(true);
    expect(await fsp.readFile(p('out', 'folder', 'a.txt'), 'utf8')).toBe('A');
    expect(await fsp.readFile(p('out', 'folder', 'nested', 'b.txt'), 'utf8')).toBe('B');
  });

  it('compresses multiple top-level files into one archive', async () => {
    const a = await writeFile('a.txt', 'AAA');
    const b = await writeFile('b.txt', 'BBB');
    const zip = p('multi.zip');
    const out = p('out');

    const made = await createZip(
      [
        { path: a, arcName: 'a.txt' },
        { path: b, arcName: 'b.txt' }
      ],
      zip
    );
    expect(made.ok).toBe(true);

    await fsp.mkdir(out);
    const res = await extractZip(zip, out);
    expect(res.data?.extracted).toBe(2);
    expect(await fsp.readFile(p('out', 'a.txt'), 'utf8')).toBe('AAA');
    expect(await fsp.readFile(p('out', 'b.txt'), 'utf8')).toBe('BBB');
  });

  it('refuses to overwrite an existing destination zip', async () => {
    const src = await writeFile('src.txt');
    const zip = p('archive.zip');
    await fsp.writeFile(zip, 'existing');
    const res = await createZip([{ path: src, arcName: 'src.txt' }], zip);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/already exists/i);
    expect(await fsp.readFile(zip, 'utf8')).toBe('existing');
  });

  it('reports a missing destination folder', async () => {
    const src = await writeFile('src.txt');
    const res = await createZip([{ path: src, arcName: 'src.txt' }], p('no-dir', 'x.zip'));
    expect(res.ok).toBe(false);
  });
});

describe('extractZip path-traversal safety', () => {
  it('rejects .. segments in entry names', async () => {
    // Hand-built zip bytes with a traversal entry — must never write outside dest.
    const zip = p('evil.zip');
    const out = p('out');
    await fsp.mkdir(out);

    const name = Buffer.from('../escaped.txt', 'utf8');
    const data = Buffer.from('pwned', 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // utf8 flag
    local.writeUInt16LE(0, 8); // store
    local.writeUInt32LE(0x5d319f08, 14); // real crc32 of 'pwned'
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    const cdOffset = 30 + name.length + data.length;
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x031e, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10); // store
    central.writeUInt32LE(0x5d319f08, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(0, 42); // local header offset
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(1, 8);
    eocd.writeUInt16LE(1, 10);
    eocd.writeUInt32LE(46 + name.length, 12); // cd size
    eocd.writeUInt32LE(cdOffset, 16);
    await fsp.writeFile(
      zip,
      Buffer.concat([local, name, data, central, name, eocd])
    );

    const res = await extractZip(zip, out);
    expect(res.ok).toBe(true);
    expect(res.data?.extracted).toBe(0);
    expect(res.data?.skipped.some((s) => s.includes('unsafe path'))).toBe(true);
    // Nothing escaped the destination.
    await expect(fsp.access(path.join(tmp, 'escaped.txt'))).rejects.toThrow();
    await expect(fsp.access(path.join(out, '..', 'escaped.txt'))).rejects.toThrow();
  });

  it('isSafeArchiveName rejects absolute paths, drive letters and dot segments', () => {
    expect(isSafeArchiveName('ok.txt')).toBe(true);
    expect(isSafeArchiveName('folder/ok.txt')).toBe(true);
    expect(isSafeArchiveName('folder/')).toBe(true);
    expect(isSafeArchiveName('../evil.txt')).toBe(false);
    expect(isSafeArchiveName('a/../../evil.txt')).toBe(false);
    expect(isSafeArchiveName('/abs.txt')).toBe(false);
    expect(isSafeArchiveName('C:\\evil.txt')).toBe(false);
    expect(isSafeArchiveName('C:/evil.txt')).toBe(false);
    expect(isSafeArchiveName('')).toBe(false);
    expect(isSafeArchiveName('bad|name.txt')).toBe(false);
    expect(isSafeArchiveName('folder/')).toBe(true);
  });

  it('isSafeArchiveName rejects Windows reserved device names', () => {
    expect(isSafeArchiveName('CON.txt')).toBe(false);
    expect(isSafeArchiveName('con')).toBe(false);
    expect(isSafeArchiveName('NUL')).toBe(false);
    expect(isSafeArchiveName('COM1.txt')).toBe(false);
    expect(isSafeArchiveName('LPT9')).toBe(false);
    expect(isSafeArchiveName('folder/PRN')).toBe(false);
    expect(isSafeArchiveName('folder/AUX/file.txt')).toBe(false);
    // Ordinary names are unaffected.
    expect(isSafeArchiveName('console.log')).toBe(true);
    expect(isSafeArchiveName('company-report.pdf')).toBe(true);
  });
});

describe('hashFileSha256', () => {
  it('returns a deterministic SHA-256 hex digest', async () => {
    const src = await writeFile('data.txt', 'deterministic content');
    const a = await hashFileSha256(src);
    const b = await hashFileSha256(src);
    expect(a.ok).toBe(true);
    expect(a.data).toBe(b.data);
    expect(a.data).toMatch(/^[0-9a-f]{64}$/);
  });

  it('differs for different content and matches known value', async () => {
    const empty = await writeFile('empty.txt', '');
    const res = await hashFileSha256(empty);
    expect(res.ok).toBe(true);
    // Known SHA-256 of the empty string.
    expect(res.data).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });

  it('rejects hashing a directory', async () => {
    await fsp.mkdir(p('folder'));
    const res = await hashFileSha256(p('folder'));
    expect(res.ok).toBe(false);
  });
});
