import { inflateRawSync, inflateSync } from 'node:zlib';

// ---------------------------------------------------------------------------
// Phase 8 — content/text extraction (local only, no uploads).
//
// Extracts searchable text from the file types the product spec lists
// (TXT/MD/JSON/CSV/code, PDF, DOCX, PPTX, XLSX). Everything is best-effort and
// honest: a file that cannot be parsed returns `{ ok: false, reason }` instead
// of fabricated text, and the index simply does not match on content for it.
// All functions are pure (Buffer → text) so they are unit-testable without
// real Office/PDF fixtures.
// ---------------------------------------------------------------------------

export interface ExtractResult {
  ok: boolean;
  text?: string;
  /** Which extractor produced the text (for "how it matched" reporting). */
  method?: 'text' | 'office_xml' | 'pdf';
  reason?: string;
}

const MAX_TEXT_FILE_BYTES = 2 * 1024 * 1024; // 2 MB
const MAX_STREAM_BYTES = 8 * 1024 * 1024; // per PDF stream

const TEXT_EXTS = new Set([
  'txt', 'md', 'markdown', 'json', 'csv', 'tsv', 'log', 'xml', 'yaml', 'yml',
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'py', 'java', 'c', 'h', 'cpp', 'hpp',
  'cs', 'go', 'rs', 'rb', 'php', 'html', 'htm', 'css', 'scss', 'less', 'sql',
  'ini', 'cfg', 'conf', 'toml', 'env', 'sh', 'bat', 'ps1'
]);

const OFFICE_EXTS = new Set(['docx', 'pptx', 'xlsx']);
const PDF_EXTS = new Set(['pdf']);

function extOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

export function isExtractable(name: string): boolean {
  return TEXT_EXTS.has(extOf(name)) || OFFICE_EXTS.has(extOf(name)) || PDF_EXTS.has(extOf(name));
}

/** Tokenize text into lowercase words (2+ chars, alphanumeric). */
export function tokenize(text: string): string[] {
  const words = text.toLowerCase().match(/[a-z0-9][a-z0-9_-]{1,63}/g) ?? [];
  return words.filter((w) => w.length >= 2);
}

// ---------------------------------------------------------------------------
// Plain text / code
// ---------------------------------------------------------------------------

function decodeText(buf: Buffer): string | null {
  // Reject binary-ish content by NUL scan in the first 8 KB.
  const probe = buf.subarray(0, Math.min(buf.length, 8192));
  if (probe.includes(0)) return null;
  return buf.toString('utf8');
}

// ---------------------------------------------------------------------------
// Office XML (docx / pptx / xlsx) — these are ZIP archives
// ---------------------------------------------------------------------------

/**
 * Read named ZIP entries via the central directory (reliable for Office files,
 * which may use data descriptors). Returns entry data, decompressed.
 */
function readZipEntries(buf: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  // Locate EOCD by scanning backwards for the signature.
  let eocd = -1;
  const start = Math.max(0, buf.length - 22 - 65536);
  for (let i = buf.length - 22; i >= start; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return out;
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n += 1) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const lho = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    if (name.length > 0 && lho + 30 <= buf.length) {
      const lNameLen = buf.readUInt16LE(lho + 26);
      const lExtraLen = buf.readUInt16LE(lho + 28);
      const dataStart = lho + 30 + lNameLen + lExtraLen;
      const dataEnd = Math.min(buf.length, dataStart + csize);
      if (dataStart <= dataEnd) {
        const raw = buf.subarray(dataStart, dataEnd);
        try {
          if (method === 0) out.set(name, Buffer.from(raw));
          else if (method === 8) out.set(name, inflateRawSync(raw));
        } catch {
          // corrupted entry — skip it
        }
      }
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

function stripXml(xml: Buffer): string {
  let s = xml.toString('utf8');
  // Strip tags, keep element text.
  s = s.replace(/<[^>]*>/g, ' ');
  // Decode common entities.
  s = s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, h) => String.fromCodePoint(parseInt(h, 16)));
  return s.replace(/\s+/g, ' ').trim();
}

function extractOfficeXml(buf: Buffer, name: string): ExtractResult {
  let entries: Map<string, Buffer>;
  try {
    entries = readZipEntries(buf);
  } catch {
    return { ok: false, reason: 'Could not parse the archive.' };
  }
  if (entries.size === 0) return { ok: false, reason: 'Archive contains no readable entries.' };
  const ext = extOf(name);
  let parts: Buffer[] = [];
  if (ext === 'docx') {
    const doc = entries.get('word/document.xml');
    if (doc) parts = [doc];
  } else if (ext === 'pptx') {
    // Every slide's text, in presentation order.
    const slides = [...entries.keys()]
      .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
      .sort((a, b) => {
        const na = Number(a.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
        const nb = Number(b.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
        return na - nb;
      })
      .map((k) => entries.get(k))
      .filter((b): b is Buffer => Boolean(b));
    parts = slides;
  } else if (ext === 'xlsx') {
    const shared = entries.get('xl/sharedStrings.xml');
    if (shared) parts.push(shared);
    // Also inline strings inside worksheet XML.
    for (const k of [...entries.keys()].filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k)).sort()) {
      const b = entries.get(k);
      if (b) parts.push(b);
    }
  }
  if (parts.length === 0) return { ok: false, reason: 'Archive does not contain document text.' };
  const text = parts.map((b) => stripXml(b)).filter((t) => t.length > 0).join(' ');
  if (text.length === 0) return { ok: false, reason: 'Document contains no extractable text.' };
  return { ok: true, text, method: 'office_xml' };
}

// ---------------------------------------------------------------------------
// PDF — best-effort text extraction from content streams
// ---------------------------------------------------------------------------

/**
 * Extract text-showing operators from an (already inflated) PDF content stream:
 * `(string) Tj` and `[ (a) (b) ] TJ`, with `Td`/`T*`/`Tj` treated as line
 * breaks. This is intentionally best-effort: PDFs whose text is not in
 * extractable streams return empty, which the caller reports honestly.
 */
function pdfTextFromStream(stream: Buffer): string {
  let s = stream.toString('latin1');
  const out: string[] = [];
  const re = /(\(((?:[^()\\]|\\.)*)\)\s*Tj|\[([^\]]*)\]\s*TJ)/g;
  let m: RegExpExecArray | null;
  let last = 0;
  while ((m = re.exec(s)) !== null) {
    // Insert a newline for text positioning when we jumped lines.
    const lineBreaks = (s.slice(last, m.index).match(/Td|T\*|TD/g) ?? []).length;
    if (lineBreaks > 0 && out.length > 0) out.push('\n');
    let token = m[2] ?? m[3];
    token = token.replace(/\(((?:[^()\\]|\\.)*)\)/g, (_mm, inner: string) => pdfUnescape(inner));
    if (token.trim()) out.push(token.trim());
    last = re.lastIndex;
  }
  return out.join(' ').replace(/\s+/g, ' ').trim();
}

function pdfUnescape(s: string): string {
  return s
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, ' ')
    .replace(/\\t/g, ' ')
    .replace(/\\\(/g, '(')
    .replace(/\\\)/g, ')')
    .replace(/\\\\/g, '\\')
    .replace(/\\(\d{3})/g, (_m, oct: string) => String.fromCharCode(parseInt(oct, 8)));
}

function extractPdf(buf: Buffer): ExtractResult {
  const out: string[] = [];
  let pos = 0;
  let scanned = 0;
  while (scanned < 64) {
    const streamIdx = buf.indexOf(Buffer.from('stream'), pos);
    if (streamIdx < 0) break;
    // Skip "stream\r\n"/"stream\n" prefix.
    let dataStart = streamIdx + 6;
    if (buf[dataStart] === 0x0d) dataStart += 1;
    if (buf[dataStart] === 0x0a) dataStart += 1;
    const endIdx = buf.indexOf(Buffer.from('endstream'), dataStart);
    if (endIdx < 0) break;
    const stream = buf.subarray(dataStart, endIdx);
    scanned += 1;
    if (stream.length > 0 && stream.length <= MAX_STREAM_BYTES) {
      let inflated: Buffer | null = null;
      try {
        // PDF FlateDecode is zlib (with header).
        inflated = inflateSync(stream);
      } catch {
        // try raw deflate as a fallback
        try {
          inflated = inflateRawSync(stream);
        } catch {
          inflated = null;
        }
      }
      if (inflated && inflated.length > 0) {
        const t = pdfTextFromStream(inflated);
        if (t) out.push(t);
      }
    }
    pos = endIdx + 9;
  }
  const text = out.join(' ').replace(/\s+/g, ' ').trim();
  if (!text) return { ok: false, reason: 'No extractable text found in this PDF.' };
  return { ok: true, text, method: 'pdf' };
}

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

/** Extract searchable text from an in-memory file buffer. Pure + testable. */
export function extractText(name: string, buf: Buffer): ExtractResult {
  const ext = extOf(name);
  if (TEXT_EXTS.has(ext)) {
    if (buf.length > MAX_TEXT_FILE_BYTES) {
      return { ok: false, reason: 'File too large to extract.' };
    }
    const text = decodeText(buf);
    if (text === null) return { ok: false, reason: 'Binary file.' };
    return { ok: true, text: text.replace(/\s+/g, ' ').trim(), method: 'text' };
  }
  if (OFFICE_EXTS.has(ext)) return extractOfficeXml(buf, name);
  if (PDF_EXTS.has(ext)) return extractPdf(buf);
  return { ok: false, reason: 'Unsupported file type.' };
}
