import { describe, expect, it } from 'vitest';
import { deflateRawSync, deflateSync } from 'node:zlib';
import { extractText, isExtractable, tokenize } from '../src/main/contentExtract';

// ---------------------------------------------------------------------------
// Phase 8 — content extraction unit tests
// ---------------------------------------------------------------------------

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

/** Build a minimal valid ZIP (stored + deflate entries) for Office fixtures. */
function buildZip(entries: { name: string; data: Buffer }[]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const method = 8; // deflate
    const cdata = deflateRawSync(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(cdata.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    parts.push(local, nameBuf, cdata);

    const centralRec = Buffer.alloc(46);
    centralRec.writeUInt32LE(0x02014b50, 0);
    centralRec.writeUInt16LE(20, 4);
    centralRec.writeUInt16LE(20, 6);
    centralRec.writeUInt16LE(0x0800, 8);
    centralRec.writeUInt16LE(method, 10);
    centralRec.writeUInt32LE(crc32(data), 16);
    centralRec.writeUInt32LE(cdata.length, 20);
    centralRec.writeUInt32LE(data.length, 24);
    centralRec.writeUInt16LE(nameBuf.length, 28);
    centralRec.writeUInt32LE(offset, 42);
    central.push(centralRec, nameBuf);
    offset += 30 + nameBuf.length + cdata.length;
  }
  const centralBuf = Buffer.concat(central);
  const cdOffset = parts.reduce((a, p) => a + p.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);
  return Buffer.concat([...parts, centralBuf, eocd]);
}

describe('extractText — plain text/code', () => {
  it('extracts UTF-8 text files', () => {
    const res = extractText('report.md', Buffer.from('# AWS migration\n\nDatabase migration plan for Kubernetes clusters.'));
    expect(res.ok).toBe(true);
    expect(res.text).toContain('Kubernetes');
    expect(res.method).toBe('text');
  });

  it('extracts CSV/JSON/code', () => {
    expect(extractText('data.csv', Buffer.from('id,name\n1,aws')).ok).toBe(true);
    expect(extractText('app.ts', Buffer.from('const x = "database migration";')).text).toContain('database migration');
    expect(extractText('config.json', Buffer.from('{"key":"kubernetes"}')).text).toContain('kubernetes');
  });

  it('honestly rejects binary files', () => {
    const res = extractText('blob.txt', Buffer.from([0x00, 0x01, 0x02, 0xff, 0x00]));
    expect(res.ok).toBe(false);
    expect(res.reason).toContain('Binary');
  });

  it('rejects oversized files honestly', () => {
    const big = Buffer.alloc(2 * 1024 * 1024 + 10, 0x61);
    const res = extractText('big.txt', big);
    expect(res.ok).toBe(false);
    expect(res.reason).toContain('too large');
  });

  it('isExtractable covers the spec formats', () => {
    for (const n of ['a.txt', 'a.md', 'a.json', 'a.csv', 'a.ts', 'a.py', 'a.pdf', 'a.docx', 'a.pptx', 'a.xlsx']) {
      expect(isExtractable(n), n).toBe(true);
    }
    expect(isExtractable('a.exe')).toBe(false);
    expect(isExtractable('a.mp4')).toBe(false);
  });
});

describe('extractText — Office XML (docx/pptx/xlsx)', () => {
  it('extracts docx text from word/document.xml', () => {
    const xml = Buffer.from('<w:document><w:body><w:p><w:r><w:t>Database migration to the cloud</w:t></w:r></w:p></w:body></w:document>');
    const zip = buildZip([{ name: 'word/document.xml', data: xml }]);
    const res = extractText('plan.docx', zip);
    expect(res.ok).toBe(true);
    expect(res.text).toContain('Database migration');
    expect(res.method).toBe('office_xml');
  });

  it('extracts pptx text from all slides in order', () => {
    const s1 = Buffer.from('<p:sld><p:sp><p:txBody><a:t>AWS presentation</a:t></p:txBody></p:sp></p:sld>');
    const s2 = Buffer.from('<p:sld><p:sp><p:txBody><a:t>Kubernetes intro</a:t></p:txBody></p:sp></p:sld>');
    const zip = buildZip([
      { name: 'ppt/slides/slide1.xml', data: s1 },
      { name: 'ppt/slides/slide2.xml', data: s2 }
    ]);
    const res = extractText('deck.pptx', zip);
    expect(res.ok).toBe(true);
    expect(res.text).toContain('AWS presentation');
    expect(res.text).toContain('Kubernetes intro');
  });

  it('extracts xlsx shared strings', () => {
    const shared = Buffer.from('<sst><si><t>Quarterly database report</t></si></sst>');
    const zip = buildZip([{ name: 'xl/sharedStrings.xml', data: shared }]);
    const res = extractText('data.xlsx', zip);
    expect(res.ok).toBe(true);
    expect(res.text).toContain('Quarterly database report');
  });

  it('honestly reports an archive without document text', () => {
    const zip = buildZip([{ name: 'custom/meta.xml', data: Buffer.from('<x><t>notes</t></x>') }]);
    const res = extractText('empty.docx', zip);
    expect(res.ok).toBe(false);
    expect(res.reason).toContain('document text');
  });

  it('rejects a non-zip Office file honestly', () => {
    const res = extractText('bad.docx', Buffer.from('this is not a zip'));
    expect(res.ok).toBe(false);
  });
});

describe('extractText — PDF best-effort', () => {
  it('extracts text from inflated content streams', () => {
    // A tiny PDF-ish buffer: one FlateDecode stream with text-showing operators.
    const content = Buffer.from('(Kubernetes migration) Tj ET', 'latin1');
    const stream = deflateSync(content); // zlib (with header) like PDF FlateDecode
    const pdf = Buffer.concat([
      Buffer.from('%PDF-1.4\nobj\n<< /Length 0 >>\nstream\n', 'latin1'),
      stream,
      Buffer.from('\nendstream\nendobj\n%%EOF', 'latin1')
    ]);
    const res = extractText('doc.pdf', pdf);
    expect(res.ok).toBe(true);
    expect(res.text).toContain('Kubernetes migration');
    expect(res.method).toBe('pdf');
  });

  it('honestly reports no extractable text', () => {
    const res = extractText('empty.pdf', Buffer.from('%PDF-1.4\nno streams here\n%%EOF'));
    expect(res.ok).toBe(false);
    expect(res.reason).toContain('No extractable text');
  });
});

describe('tokenize', () => {
  it('produces lowercase alphanumeric terms', () => {
    expect(tokenize('Find PDFs mentioning Kubernetes')).toContain('kubernetes');
    expect(tokenize('database migration')).toEqual(['database', 'migration']);
  });
});
