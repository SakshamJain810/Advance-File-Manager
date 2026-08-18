import * as os from 'node:os';
import * as path from 'node:path';
import type { AgentContext, SearchScope } from '../../shared/agentTypes';
import type { FileEntry } from '../../shared/types';
import { FILE_CATEGORIES, categoryForWord, primaryExtension } from '../../shared/fileCategories';

// ---------------------------------------------------------------------------
// Natural-language file search foundation.
//
// This is a deterministic, rule-based intent parser — NOT fake AI. It converts
// requests like "find videos larger than 1GB on D:" into structured search
// criteria the existing search engine can execute. A future LLM provider can
// replace this parser behind the same LLMProvider interface without changing
// the orchestrator. The existing local search keeps working independently.
// ---------------------------------------------------------------------------

export interface SearchCriteria {
  rootDir?: string;
  query?: string;
  ext?: string;
  minSize?: number;
  maxSize?: number;
  minModified?: number;
  maxModified?: number;
  includeDirs?: boolean;
  limit?: number;
}

export type IntentKind =
  | 'search'
  | 'content_search'
  | 'find_large_files'
  | 'find_old_files'
  | 'find_recent_files'
  | 'find_duplicates'
  | 'find_empty_folders'
  | 'find_largest_folders'
  | 'folder_stats'
  | 'disk_usage'
  | 'cleanup'
  | 'create_folder'
  | 'open_folder'
  | 'open_file'
  | 'open_location'
  | 'share_send'
  | 'move_files'
  | 'copy_files'
  | 'rename'
  | 'delete'
  | 'permanent_delete'
  | 'compress'
  | 'extract'
  | 'restore'
  | 'list_recycle_bin'
  | 'empty_recycle_bin'
  | 'vision_analyze'
  | 'memory_add'
  | 'memory_list'
  | 'memory_remove'
  | 'schedule_automation'
  | 'organize'
  | 'find_and_act'
  | 'clarify'
  | 'unsupported';

/** The mutation the agent runs on a search's results (kind === 'find_and_act'). */
export interface FindAndActAction {
  type: 'move' | 'copy' | 'trash' | 'permanent_delete' | 'compress';
  /** Resolved destination for move/copy. */
  destination?: string;
}

export interface ParsedIntent {
  kind: IntentKind;
  criteria?: SearchCriteria;
  /** Resolved destination / target path for actions. */
  targetPath?: string;
  targetName?: string;
  /**
   * Resolved source paths for actions — from the current selection or the
   * previous result set ("those", "the selected ones", "the largest one").
   * Never invented.
   */
  targetPaths?: string[];
  /** Action to run on search results (kind === 'find_and_act'). */
  action?: FindAndActAction;
  /**
   * Destination the user asked to share/send to (kind === 'share_send').
   * Resolved against the REAL discovered destination registry — never guessed.
   */
  destinationQuery?: string;
  /** Restore EVERY item currently in the Recycle Bin (kind === 'restore'). */
  restoreAll?: boolean;
  /** Label for memory commands (kind === 'memory_add' / 'memory_remove'). */
  memoryLabel?: string;
  /** Where the operation should run (folder / drive / whole PC). */
  scope?: SearchScope;
  explanation: string;
  confidence: 'high' | 'medium' | 'low';
}

const BYTES: Record<string, number> = {
  b: 1,
  byte: 1,
  bytes: 1,
  kb: 1024,
  k: 1024,
  kib: 1024,
  mb: 1024 ** 2,
  m: 1024 ** 2,
  mib: 1024 ** 2,
  gb: 1024 ** 3,
  g: 1024 ** 3,
  gib: 1024 ** 3,
  tb: 1024 ** 4,
  t: 1024 ** 4
};

// Category words come from the centralized shared/fileCategories module
// (video, image, audio, document, spreadsheet, presentation, archive,
// application, code). Category labels/keys/aliases map to their primary
// extension; the module owns the canonical extension lists.
const EXT_BY_CATEGORY: Record<string, string[]> = (() => {
  const out: Record<string, string[]> = {};
  for (const cat of FILE_CATEGORIES) {
    out[cat.key] = [...cat.extensions];
    for (const alias of cat.aliases ?? []) out[alias] = [...cat.extensions];
  }
  // Compatibility: singular "pdf" category word.
  out.pdf = ['pdf'];
  return out;
})();

/**
 * Bare extension words usable directly in a request ("ZIP files", "MP4 files").
 * Anything here is recognized without a dot or a category word.
 */
const KNOWN_EXTENSION_WORDS: Record<string, string> = {
  zip: 'zip',
  rar: 'rar',
  '7z': '7z',
  gz: 'gz',
  tar: 'tar',
  iso: 'iso',
  exe: 'exe',
  msi: 'msi',
  apk: 'apk',
  pdf: 'pdf',
  txt: 'txt',
  md: 'md',
  log: 'log',
  csv: 'csv',
  json: 'json',
  xml: 'xml',
  sql: 'sql',
  png: 'png',
  jpg: 'jpg',
  jpeg: 'jpeg',
  gif: 'gif',
  bmp: 'bmp',
  webp: 'webp',
  svg: 'svg',
  mp4: 'mp4',
  mkv: 'mkv',
  avi: 'avi',
  mov: 'mov',
  webm: 'webm',
  mp3: 'mp3',
  wav: 'wav',
  flac: 'flac',
  doc: 'doc',
  docx: 'docx',
  xls: 'xls',
  xlsx: 'xlsx',
  ppt: 'ppt',
  pptx: 'pptx'
};

const HOME_FOLDERS: Record<string, string> = {
  desktop: 'Desktop',
  documents: 'Documents',
  downloads: 'Downloads',
  pictures: 'Pictures',
  videos: 'Videos',
  music: 'Music',
  movies: 'Videos',
  images: 'Pictures',
  'my documents': 'Documents',
  'my pictures': 'Pictures',
  'my videos': 'Videos',
  'my music': 'Music'
};

const DAY = 24 * 60 * 60 * 1000;

function parseSize(raw: string): number | null {
  const m = raw.match(/(\d+(?:\.\d+)?)\s*(bytes?|kb|kib|mb|mib|gb|gib|tb|k|m|g|t|b)\b/i);
  if (!m) return null;
  const unit = m[2].toLowerCase();
  const mult = BYTES[unit];
  if (!mult) return null;
  return Math.round(parseFloat(m[1]) * mult);
}

// Patterns that mean "search the whole computer".
const THIS_PC_PATTERNS: RegExp[] = [
  /\b(?:on|across|in|at)\s+(?:my\s+)?(?:pc|computer)\b/i,
  /\b(?:whole|entire)\s+(?:pc|computer|system)\b/i,
  /\bmy\s+(?:whole|entire)\s+(?:pc|computer|system)\b/i,
  /\b(?:all|every|each)\s+(?:the\s+)?(?:drives?|disks?)\b/i,
  /\b(?:across|over|throughout)\s+(?:my\s+|the\s+)?(?:drives?|disks?)\b/i,
  /\bthis\s+pc\b/i,
  /\bsearch\s+all\s+drives\b/i,
  /\beverywhere\b/i
];

/** True when the request explicitly asks for a whole-PC scan. */
export function isThisPcRequest(raw: string): boolean {
  return THIS_PC_PATTERNS.some((re) => re.test(raw));
}

/**
 * Drive-letter references: "D:", "D.", "on D.", "D drive", "on D drive".
 * A letter alone requires a colon/dot (optionally followed by a slash); the
 * "<letter> drive" form requires a preposition before it (or the whole text
 * being exactly "D drive") — so phrases like "every drive" never resolve to
 * a drive letter.
 */
function parseDriveLetter(raw: string): string | null {
  const lower = raw.toLowerCase();
  const colon = lower.match(/\b([a-z])\s*[:.]\s*(?:[\\/]|$|[\s.,;:!?])/);
  if (colon) return colon[1].toUpperCase();
  // "<letter> drive" — only when the preceding word is a real drive verb or
  // preposition ("on D drive", "is C drive full", "search D drive"). "every
  // drive" / "each drive" / "my drive" never resolve to a letter.
  const word = lower.match(/\b(?:on|in|to|from|into|of|at|is|the|my|search|find|scan|open|show|list|for)\s+([a-z])\s+drive\b/);
  if (word) return word[1].toUpperCase();
  // "on D" / "in D" — a bare letter after a real preposition at a word end
  // ("what is taking space on D"). "in Downloads" never matches (lookahead).
  const barePrep = lower.match(/\b(?:on|in|at)\s+([a-z])(?=[\s.,;:!?]|$)/);
  if (barePrep) return barePrep[1].toUpperCase();
  // Bare "D drive" / "D drive." when the whole location fragment is exactly
  // that (eg parseMove receives "D drive" after stripping "move … to").
  const bare = lower.match(/^([a-z])\s+drive\b[.\s,!?;:]*$/);
  if (bare) return bare[1].toUpperCase();
  return null;
}

/** Scope/connector phrases that can trail a full path ("D:\\Projects on my PC"). */
const PATH_TRAILING_SCOPE_RE =
  /\s+(?:on|in|across|over|at|for|from|to)\s+(?:(?:my|our|the)\s+)?(?:pc|computer|system|drives?|disks?|desktop|downloads|documents|pictures|videos|music|everywhere)\s*$/i;

/** Search verbs that can introduce a query AFTER a full path ("search C:\\X for pdfs"). */
const SEARCH_VERB_RE = /\b(?:find|search|show|list|look\s+for|get|scan|locate)\b/i;

/**
 * Query-clause introducers that can trail a full path in a search phrase
 * ("C:\\X for pdfs", "C:\\X about reports", "C:\\X that mention kubernetes").
 * These words START a query clause — they are never part of the path.
 */
const PATH_TRAILING_QUERY_RE =
  /\s+(?:for|about|matching|named|containing|mention(?:ing|s|ed)?|related\s+to|that\s+mention(?:s|ed)?)\b[^]*$/i;

function fullPathOf(raw: string): string | null {
  const fullPath = raw.match(/\b([a-z]):[\\/]([a-z0-9 _\\/.-]{1,120})/i);
  if (!fullPath) return null;
  const letter = fullPath[1].toUpperCase();
  let rest = fullPath[2].replace(/[\\/]+/g, '\\').trim();
  // "search C:\\Projects for pdfs" — a query clause after the path is NOT part
  // of the path. Gated on an explicit search verb so a bare path whose last
  // folder is literally "for work" / "about time" is never truncated.
  if (SEARCH_VERB_RE.test(raw)) {
    rest = rest.replace(PATH_TRAILING_QUERY_RE, '');
  }
  // "D:\Projects on my PC" — the scope phrase is NOT part of the path.
  rest = rest.replace(PATH_TRAILING_SCOPE_RE, '').replace(/[\s.,;:!?]+$/, '');
  return rest ? `${letter}:\\${rest}` : null;
}

/**
 * Resolve where an operation should run. Scope priority (per product spec):
 * 1 explicit path → 2 explicit drive → 3 explicit folder → 4 whole-PC language
 * → 5 current folder/drive → 6 user home → 7 narrow safe default (current
 * folder). An explicit user location NEVER silently falls back to home.
 */
export function parseScope(raw: string, ctx: AgentContext | undefined): SearchScope {
  const lower = raw.toLowerCase();
  const home = os.homedir();

  // 1. Full drive path: "D:\Projects" (original casing — real filesystem path)
  const fullPath = fullPathOf(raw);
  if (fullPath) {
    return { type: 'custom_path', rootDir: fullPath, label: fullPath };
  }

  // 2. Explicit drive letter
  const drive = parseDriveLetter(raw);
  if (drive) {
    return { type: 'specific_drive', rootDir: `${drive}:\\`, label: `${drive}:` };
  }

  // 3. Known home subfolders → specific folder. Only when the folder is
  // clearly a location ("in Downloads", "my Documents", "the Videos folder",
  // "open Downloads") — a bare category word like "videos" must not resolve
  // to the Videos folder.
  for (const [phrase, folder] of Object.entries(HOME_FOLDERS)) {
    const re = new RegExp(`\\b(?:in|on|into|from|to|the|my|our|open)\\s+(?:the\\s+)?${phrase}(?:\\s+folder)?\\b`, 'i');
    if (re.test(lower)) return { type: 'specific_folder', rootDir: path.join(home, folder), label: folder };
  }

  // 4. Whole-PC language ("in my pc", "everywhere", "all drives", …).
  if (isThisPcRequest(raw)) {
    return { type: 'this_pc', label: 'This PC', drives: [] };
  }

  // 5. Explicit current folder / drive
  if (/\bthis drive\b|\bcurrent drive\b/i.test(lower)) {
    const current = ctx?.selectedDrive ?? driveRootOf(ctx?.currentDir);
    return { type: 'current_drive', rootDir: current ?? home, label: current ?? 'Current drive' };
  }
  if (/\bhere\b|\bthis folder\b|\bcurrent (folder|directory)\b/i.test(lower)) {
    return { type: 'current_folder', rootDir: ctx?.currentDir ?? home, label: ctx?.currentDir ?? 'Current folder' };
  }

  // 6. User home
  if (/\bhome (directory|folder)?\b|\bmy home\b|\buser folder\b/i.test(lower)) {
    return { type: 'user_home', rootDir: home, label: 'Home' };
  }

  // 7. Default: the narrow safe scope — current folder.
  return { type: 'current_folder', rootDir: ctx?.currentDir ?? home, label: ctx?.currentDir ?? 'Current folder' };
}

function driveRootOf(dir: string | undefined): string | null {
  if (!dir) return null;
  const m = dir.match(/^([a-z]):\\?/i);
  return m ? `${m[1].toUpperCase()}:\\` : null;
}

function parseLocation(raw: string, ctx: AgentContext | undefined): string | null {
  // Full drive path first: "D:\Projects", "D:/Projects"
  const fullPath = fullPathOf(raw);
  if (fullPath) return fullPath;
  // Drive letter: "on D:", "in D drive", "D drive", "d:", "on D." anywhere
  const drive = parseDriveLetter(raw);
  if (drive) return `${drive}:\\`;
  // Known home subfolders
  const home = os.homedir();
  const lower = raw.toLowerCase();
  for (const [phrase, folder] of Object.entries(HOME_FOLDERS)) {
    const re = new RegExp(`\\b(?:the\\s+)?${phrase}\\b`, 'i');
    if (re.test(lower)) return path.join(home, folder);
  }
  // Current directory as fallback for "here" / "this folder"
  if (/\bhere\b|\bthis folder\b|\bcurrent (folder|directory)\b/i.test(lower)) {
    return ctx?.currentDir ?? home;
  }
  return null;
}

function parseTime(raw: string): { minModified?: number; maxModified?: number } {
  const lower = raw.toLowerCase();
  if (/today/.test(lower)) return { minModified: Date.now() - DAY };
  if (/yesterday/.test(lower)) return { minModified: Date.now() - 2 * DAY, maxModified: Date.now() - DAY };
  if (/this week|past week|last week/.test(lower)) return { minModified: Date.now() - 7 * DAY };
  if (/this month|past month|last month/.test(lower)) return { minModified: Date.now() - 30 * DAY };
  if (/this year/.test(lower)) return { minModified: Date.now() - 365 * DAY };

  const days = raw.match(/(\d+)\s*(?:days?|d)\s*(ago)?\b/i);
  if (days) {
    const n = parseInt(days[1], 10);
    if (/older than|more than|at least|over/.test(lower)) return { maxModified: Date.now() - n * DAY };
    return { minModified: Date.now() - n * DAY };
  }
  const weeks = raw.match(/(\d+)\s*(?:weeks?|w)\b/i);
  if (weeks) return { maxModified: Date.now() - parseInt(weeks[1], 10) * 7 * DAY };
  const months = raw.match(/(\d+)\s*(?:months?|mo)\b/i);
  if (months) return { maxModified: Date.now() - parseInt(months[1], 10) * 30 * DAY };
  // Bare age words ("old installers", "stale files") mean "not modified in a
  // long time" — same 180-day threshold the cleanup engine uses. "how old"
  // is a question about one file, not an age filter.
  if (/\bhow\s+old\b/.test(lower)) return {};
  if (/\b(?:old|older|stale|unused)\b/.test(lower)) {
    return { maxModified: Date.now() - 180 * DAY };
  }
  return {};
}

function parseExtension(raw: string): string | null {
  const lower = raw.toLowerCase();
  // explicit ".pdf" / ".zip" anywhere
  const dot = lower.match(/\.([a-z0-9]{1,8})\b/);
  if (dot) return dot[1];
  // bare extension word: "zip files", "mp4 files", "pdfs" — checked BEFORE
  // categories so that "PNG images" resolves to png rather than the generic
  // image category's first entry.
  for (const [word, ext] of Object.entries(KNOWN_EXTENSION_WORDS)) {
    if (new RegExp(`\\b${word}s?\\b`, 'i').test(lower)) return ext;
  }
  // category words (video, image, excel, archive, …) via centralized module
  for (const [category, exts] of Object.entries(EXT_BY_CATEGORY)) {
    if (new RegExp(`\\b${category}s?\\b`, 'i').test(lower)) {
      return exts[0];
    }
  }
  // Centralized category aliases ("spreadsheets", "installers", "photos")
  const byWord = categoryForWord(raw);
  if (byWord) return primaryExtension(byWord);
  return null;
}

function isExtensionWord(word: string): boolean {
  const w = word.toLowerCase();
  return KNOWN_EXTENSION_WORDS[w] !== undefined || EXT_BY_CATEGORY[w] !== undefined;
}

function parseNameQuery(raw: string): string | null {
  const clean = (s: string): string => s.trim().replace(/[.!?;:,]+$/, '');
  const m = raw.match(/(?:containing|named|about|related to|matching|mention(?:ing|s|ed)?|for)\s+["']?([a-z0-9][a-z0-9 _.-]{1,60})["']?/i);
  if (m) {
    const q = clean(m[1]);
    // "for pdf files" / "for txt files" — the extension filter already covers
    // the type; keeping "<ext> files" as a NAME query would match nothing. A
    // trailing " file(s)" is stripped so "for work files" → "work".
    const trailing = q.match(/^(.*?)\s+files?$/i);
    if (trailing) {
      const head = trailing[1].trim();
      if (head.length === 0) return null;
      if (/^[a-z0-9]{1,8}$/i.test(head) && isExtensionWord(head)) return null;
      return head;
    }
    return q;
  }
  // "Where is report.pdf?" → search for files named like the target.
  const where = raw.match(/\bwhere\s+(?:is|are)\s+["']?([a-z0-9][a-z0-9 _.-]{1,60})["']?/i);
  if (where) return clean(where[1]);
  // Direct object after a search verb: "find Pass_Mgmt.txt in my pc",
  // "search my PC for budget 2024.xlsx", "locate 'quarterly report.pdf'".
  // Only a token that looks like a concrete filename (has an extension, or is
  // quoted, or contains a path-style separator) is treated as a name query —
  // a bare category word ("find PDFs in my pc") never becomes one.
  const direct = raw.match(
    /\b(?:find|search|look\s+for|locate|get)\s+["']?([a-z0-9_][a-z0-9_ .-]{0,79}(?:\.[a-z0-9]{1,8}))["']?/i
  );
  if (direct) {
    const q = clean(direct[1]);
    const last = q.split(/\s+/).pop() ?? '';
    const lastIsExtWord = /^[a-z0-9]{1,8}$/i.test(last) && isExtensionWord(last);
    // "find PDFs in my pc" → last token "pdfs" is a category word, not a name.
    if (!lastIsExtWord) return q;
  }
  const directNoExt = raw.match(/\b(?:find|search|look\s+for|locate)\s+["']?([a-z0-9_][a-z0-9_ .-]{0,79})["']?(?:\s+(?:in|on|across|at|under|within)\b|$)/i);
  if (directNoExt && !/\b(?:files?|folders?|videos?|pdfs?|docs?|images?|photos?|music|songs?|backups?|zips?|archives?|everything|anything)\b/i.test(directNoExt[1])) {
    const q = clean(directNoExt[1]);
    // "find large files" / "find old files" — feature words, not filenames.
    if (!/\b(?:large|small|old|new|recent|hidden|empty|all|any)\b/i.test(q)) return q;
  }
  return null;
}

function hasActionWords(raw: string, words: string[]): boolean {
  return words.some((w) => new RegExp(`\\b${w}\\b`, 'i').test(raw));
}

function parseCreateFolder(raw: string, ctx: AgentContext | undefined): ParsedIntent | null {
  const m = raw.match(/(?:create|make|add|new)\s+(?:a\s+|an\s+)?(?:new\s+)?folder\s+(?:called\s+|named\s+)?["']?([^"']{1,80})["']?\s*(?:in\s+(.+))?$/i);
  if (!m) return null;
  const name = m[1].trim().replace(/[.!?,;:]+$/, '');
  if (!name) {
    return {
      kind: 'clarify',
      explanation: 'I can create a folder for you — what should it be called?',
      confidence: 'low'
    };
  }
  const where = m[2]?.trim();
  const parent = where ? parseLocation(`${where}`, ctx) : ctx?.currentDir ?? os.homedir();
  if (!parent) {
    return {
      kind: 'clarify',
      explanation: 'I could not figure out where to create the folder. Which directory should I use?',
      confidence: 'low'
    };
  }
  return {
    kind: 'create_folder',
    targetPath: parent,
    targetName: name,
    explanation: `Create folder "${name}" in ${parent}.`,
    confidence: 'high'
  };
}

function parseMove(raw: string, ctx: AgentContext | undefined): ParsedIntent | null {
  // Only an explicit move/transfer/put/place request — never a passive
  // "in <folder>" inside a search phrase like "find PDFs in D drive".
  if (!/\bmove\b|\btransfer\b|\bput\b|\bplace\b/i.test(raw)) return null;
  const destMatch = raw.match(/\b(?:to|into)\s+(.+)$/i) ?? raw.match(/\b(?:in)\s+(.+)$/i);
  if (!destMatch) return null;
  const dest = parseLocation(destMatch[1], ctx);
  if (!dest) {
    return {
      kind: 'clarify',
      explanation: 'I need to know the destination folder before moving files.',
      confidence: 'low'
    };
  }
  // Source = explicit selection, or the previous result set when the request
  // refers to it ("Move those to D:\\Archive", "Move the largest one …").
  const set = resolveResultSet(raw, ctx);
  const sources = set ? set.map((e) => e.path) : (ctx?.selectedFiles ?? []);
  return {
    kind: 'move_files',
    targetPath: dest,
    targetPaths: sources.length > 0 ? sources : undefined,
    explanation:
      sources.length > 0
        ? `Move ${sources.length} item(s) to ${dest}.`
        : `Move files to ${dest}.`,
    confidence: sources.length > 0 ? 'high' : 'medium'
  };
}

// ---------------------------------------------------------------------------
// Phase 5: result-set references + compound find-then-act requests.
// ---------------------------------------------------------------------------

/**
 * Phrases that explicitly point at a previous result set / selection. Bare
 * "it" is only counted next to an action verb ("Open it.", "Zip it."), never
 * as a bare noun, so a plain sentence can never surprise-resolve.
 */
const RESULT_SET_RE =
  /\b(those|these|them|the (?:selected|previous|matching|found) (?:files?|items?|ones)|the results?|selected files|the largest one|the biggest one|the first (?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|few))\b/i;

function referencesResultSet(raw: string): boolean {
  if (RESULT_SET_RE.test(raw)) return true;
  return /\bit\b/i.test(raw) && /\b(open|move|copy|delete|trash|compress|extract|zip|restore)\b/i.test(raw);
}

function largestOf(entries: FileEntry[]): FileEntry {
  let best = entries[0];
  for (const e of entries) {
    if (e.size > best.size) best = e;
  }
  return best;
}

/** "the largest one", "the first N", "all of them" selectors. */
const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10
};

function selectFromSet(raw: string, pool: FileEntry[]): FileEntry[] | null {
  const lower = raw.toLowerCase();
  if (/\bthe largest one\b|\bthe biggest one\b/.test(lower)) return [largestOf(pool)];
  const first = lower.match(/\bfirst\s+(\d+)\b/);
  if (first) return pool.slice(0, parseInt(first[1], 10));
  const firstWord = lower.match(/\bfirst\s+(one|two|three|four|five|six|seven|eight|nine|ten|few)\b/);
  if (firstWord) return pool.slice(0, firstWord[1] === 'few' ? 3 : (NUMBER_WORDS[firstWord[1]] ?? 3));
  if (/\b(?:all|every)\b/.test(lower)) return [...pool];
  return null; // whole set
}

function entryPool(ctx: AgentContext | undefined): FileEntry[] {
  if (ctx?.previousResults && ctx.previousResults.length > 0) return ctx.previousResults;
  if (ctx?.selectedFiles && ctx.selectedFiles.length > 0) {
    return ctx.selectedFiles.map((p) => ({
      name: p.split(/[\\/]+/).pop() ?? p,
      path: p,
      kind: 'file' as const,
      size: 0,
      modified: 0
    }));
  }
  return [];
}

/**
 * Resolve "those / these / the selected ones / the largest one / it" to real
 * entries from the previous result set (falling back to the current selection).
 * Returns null when the request does not reference a set or none is available
 * — callers must NEVER invent sources when this is null.
 */
export function resolveResultSet(raw: string, ctx: AgentContext | undefined): FileEntry[] | null {
  if (!referencesResultSet(raw)) return null;
  const pool = entryPool(ctx);
  if (pool.length === 0) return null;
  return selectFromSet(raw, pool) ?? pool;
}

/**
 * Build search criteria from a clause (extension, query, size, dates, scope).
 * Mirrors the generic search branch so compound requests reuse the same rules.
 */
function buildCriteriaFromText(text: string, scope: SearchScope, ctx: AgentContext | undefined): SearchCriteria {
  const criteria: SearchCriteria = {};
  if (scope.type !== 'this_pc') criteria.rootDir = scope.rootDir ?? ctx?.currentDir ?? os.homedir();
  const ext = parseExtension(text);
  if (ext) criteria.ext = ext;
  const query = parseNameQuery(text);
  if (query) criteria.query = query;
  const time = parseTime(text);
  if (time.minModified) criteria.minModified = time.minModified;
  if (time.maxModified) criteria.maxModified = time.maxModified;
  const size = parseSize(text);
  if (size !== null) {
    if (/\b(smaller|under|below|less than|maximum)\b/i.test(text)) criteria.maxSize = size;
    else if (/\b(larger|bigger|above|over|more than|at least|minimum)\b/i.test(text)) criteria.minSize = size;
  }
  if (/\b(folder|directory)s?\b/i.test(text)) criteria.includeDirs = true;
  return criteria;
}

/** True when a clause carries real searchable criteria (ext/query/size/date/age). */
function hasSearchCriteria(text: string): boolean {
  const lower = text.toLowerCase();
  if (parseSize(text) !== null) return true;
  const t = parseTime(text);
  if (t.minModified !== undefined || t.maxModified !== undefined) return true;
  if (parseExtension(text) !== null) return true;
  if (parseNameQuery(text) !== null) return true;
  return /\b(old|older|recent|recently|stale|unused|haven'?t|not (?:been )?(?:modified|opened|touched)|junk|temp|temporary|empty|duplicate|large|big)\b/.test(lower);
}

function parseCompoundAction(verb: string, text: string, ctx: AgentContext | undefined): FindAndActAction | null {
  const v = verb.toLowerCase();
  if (v === 'permanently delete') return { type: 'permanent_delete' };
  if (v === 'delete' || v === 'remove' || v === 'trash') {
    return { type: /permanently/.test(text) ? 'permanent_delete' : 'trash' };
  }
  if (v === 'compress' || v === 'zip') return { type: 'compress' };
  // move / copy need a real destination — never guessed.
  const dest = parseLocation(text, ctx);
  if (!dest) return null;
  return { type: v === 'copy' ? 'copy' : 'move', destination: dest };
}

/**
 * Compound requests: "Find all ZIP files larger than 500 MB and move them to
 * D:\\Archive" or "Delete the old installers". Returns a find_and_act intent
 * whose criteria drive a read-only search; the mutation is proposed AFTER the
 * search shows real results, behind the normal confirmation gate. When the
 * phrase has no real criteria ("delete this file") returns null so the plain
 * action handlers keep their existing behavior.
 */
export function parseFindAndAct(raw: string, ctx: AgentContext | undefined): ParsedIntent | null {
  const lower = raw.toLowerCase();

  // Pattern A: "<search clause> and/then <action clause>"
  const split = lower.match(
    /\b(?:find|search|show|list|get|locate|scan)\b[\s\S]*?\b(?:and|then)\s+(move|copy|delete|trash|remove|permanently delete|compress|zip)\b/i
  );
  if (split) {
    const verb = split[1].toLowerCase();
    const verbOffset = (split.index ?? 0) + split[0].toLowerCase().lastIndexOf(verb);
    const searchText = raw.slice(0, verbOffset).trim();
    const actionText = raw.slice(verbOffset).trim();
    const action = parseCompoundAction(verb, actionText, ctx);
    if (!action) return null;
    const scope = parseScope(searchText, ctx);
    const criteria = buildCriteriaFromText(searchText, scope, ctx);
    return {
      kind: 'find_and_act',
      scope,
      criteria,
      action,
      explanation: `Search for matching files first, then ${actionVerbLabel(action)}. Nothing is changed until you confirm.`,
      confidence: 'high'
    };
  }

  // Pattern B: "<action verb> <criteria>" — "Delete the old installers."
  const b = lower.match(
    /^(?:please\s+)?(move|copy|delete|trash|remove|permanently delete|compress|zip)\s+(?:all\s+|the\s+|any\s+|every\s+)?(.+)$/i
  );
  if (!b) return null;
  const verb = b[1].toLowerCase();
  const remainder = raw.slice((b.index ?? 0) + b[0].length - b[2].length);
  const action = parseCompoundAction(verb, raw, ctx);
  if (!action) return null;
  // Strip the destination phrase before judging criteria/scope so "move those
  // to D:\Archive" stays a result-set move and never a "zip" search (the word
  // "Archive" is also a file category). "on D drive" / "in Downloads" remain
  // scope phrases, not destinations.
  const scopeText = remainder.replace(/\b(?:to|into)\s+(?:[a-z]:[\\/][^ \n]*|[a-z]\s+drive\b|[a-z]:\b)[^]*$/i, '').trim();
  if (!hasSearchCriteria(scopeText)) return null;
  const scope = parseScope(scopeText, ctx);
  const criteria = buildCriteriaFromText(scopeText, scope, ctx);
  return {
    kind: 'find_and_act',
    scope,
    criteria,
    action,
    explanation: `Search for matching files first, then ${actionVerbLabel(action)}. Nothing is changed until you confirm.`,
    confidence: 'high'
  };
}

function actionVerbLabel(action: FindAndActAction): string {
  switch (action.type) {
    case 'move':
      return `move the matches to ${action.destination ?? 'the destination'}`;
    case 'copy':
      return `copy the matches to ${action.destination ?? 'the destination'}`;
    case 'trash':
      return 'move the matches to the Recycle Bin (reversible)';
    case 'permanent_delete':
      return 'permanently delete the matches (irreversible)';
    case 'compress':
      return 'compress the matches into a ZIP archive';
  }
}

// ---------------------------------------------------------------------------
// Phase 5.2: unified Share / Send To intent.
// ---------------------------------------------------------------------------

function cleanDestQuery(s: string): string {
  return s
    .trim()
    .replace(/[.!?;:,]+$/, '')
    .replace(/^(?:please\s+)?(?:the|my|your)\s+/i, '')
    .trim();
}

/**
 * "Send this to WhatsApp", "Share this with Teams", "Send these files to
 * Desktop", "Share these files", "Open the Windows share sheet".
 *
 * The destination is a QUERY — it is resolved against the REAL discovered
 * destination registry at execution time. An unavailable destination is
 * reported honestly; it is never guessed into existence.
 */
export function parseShareIntent(raw: string, ctx: AgentContext | undefined): ParsedIntent | null {
  const lower = raw.toLowerCase();
  const sources = resolveResultSet(raw, ctx)?.map((e) => e.path) ?? ctx?.selectedFiles ?? [];

  // "open the windows share sheet" / "open the share sheet"
  if (/\b(?:open|launch|show)\s+(?:the\s+)?(?:windows\s+)?share\s+sheet\b/.test(lower)) {
    return {
      kind: 'share_send',
      destinationQuery: 'windows share sheet',
      targetPaths: sources.length > 0 ? sources : undefined,
      explanation: 'Open the native Windows Share Sheet for the selected item(s).',
      confidence: 'high'
    };
  }

  const hasShareVerb = /\bshare\b/.test(lower);
  const hasSendVerb = /\bsend\b/.test(lower);
  if (!hasShareVerb && !hasSendVerb) return null;

  // Only "send" with an explicit selection reference is a share request
  // ("send these/this/those/it/the selected ... to X"). Bare "send the
  // report" stays a move/search phrase and is left to those handlers.
  const isSendWithSelection = hasSendVerb && /\b(?:this|these|those|them|it|that|the (?:selected|files?|folders?|item)s?)\b/.test(lower);
  if (hasSendVerb && !isSendWithSelection) return null;

  const destAfter = lower.match(/\b(?:share|send)\b[\s\S]*?\b(?:to|with|via|on|into|through)\s+(.+?)[.!?]*$/i);
  let destQuery: string | null = null;
  if (destAfter) {
    destQuery = cleanDestQuery(destAfter[1]);
  } else if (hasShareVerb && /\bshare\s+sheet\b/.test(lower)) {
    destQuery = 'windows share sheet';
  } else if (hasShareVerb && !destAfter) {
    // "Share these files" with no named target → the native share sheet
    // decides the targets (real Windows behavior).
    destQuery = 'windows share sheet';
  }
  if (!destQuery) return null;

  return {
    kind: 'share_send',
    destinationQuery: destQuery,
    targetPaths: sources.length > 0 ? sources : undefined,
    explanation:
      sources.length > 0
        ? `Share ${sources.length} item(s) via ${destQuery}.`
        : `Share the selected items via ${destQuery}.`,
    confidence: sources.length > 0 ? 'high' : 'medium'
  };
}

/**
 * Merge a follow-up request into the previous one so refinements like
 * "Only on D drive" or "Only above 500 MB" keep the earlier criteria.
 * Returns the combined text when the current text looks like a refinement,
 * otherwise the current text untouched.
 */
/** Phrases that pin the operation to a specific scope (drive / folder / PC). */
const OWN_SCOPE_RE =
  /(?:on|across|in|at)\s+(?:my\s+)?(?:pc|computer)\b|\bthis\s+pc\b|\b(?:whole|entire)\s+(?:pc|computer|system)\b|\bmy\s+(?:whole|entire)\s+(?:pc|computer|system)\b|\beverywhere\b|\b(?:all|every|each)\s+(?:the\s+)?(?:drives?|disks?)\b|\b(?:across|over)\s+(?:my\s+|the\s+)?(?:drives?|disks?)\b|\b(?:on|in|to|from|into)\s+(?:the|my\s+)?(?:[a-z]\s*[:.]|[a-z]\s+drive|desktop|downloads|documents|pictures|videos|music|home|here|this folder|current (?:folder|drive))(?=[\s.,;:!?\\/]|$)/i;

/** Scope phrases that may be left over from the previous request. */
const PREV_SCOPE_STRIPS: RegExp[] = [
  /\s+(?:on|across|in|at)\s+(?:my\s+)?(?:pc|computer)\b/gi,
  /\s+(?:whole|entire)\s+(?:pc|computer|system)\b/gi,
  /\s+my\s+(?:whole|entire)\s+(?:pc|computer|system)\b/gi,
  /\s+(?:all|every|each)\s+(?:the\s+)?(?:drives?|disks?)\b/gi,
  /\s+(?:across|over)\s+(?:my\s+|the\s+)?(?:drives?|disks?)\b/gi,
  /\s+this\s+pc\b/gi,
  /\s+everywhere\b/gi,
  /\s+(?:on|in|to|from|into)\s+[a-z]\s*[:.]/gi,
  /\s+(?:on|in)\s+[a-z]\s+drive\b/gi,
  /\s+in\s+(?:the|my\s+)?(?:desktop|downloads|documents|pictures|videos|music)\b/gi,
  /\s+in\s+[a-z]:[\\/][a-z0-9 _\\/-]+/gi
];

export function mergeFollowUp(previous: string | undefined, current: string): string {
  const prev = previous?.trim();
  const cur = current.trim();
  if (!prev || !cur) return cur;
  const lower = cur.toLowerCase();
  const isRefinement =
    /^(only|just|also|and|then|now|actually|instead)\b/i.test(cur) ||
    /\b(on|in)\s+(?:the|my\s+)?([a-z]\s*[:.]?|[a-z]\s+drive|desktop|downloads|documents|pictures|videos|music)\b/i.test(lower) ||
    /\b(above|over|under|below|larger|smaller|bigger|more than|less than|at least)\b/i.test(lower) ||
    /\b(today|yesterday|this week|this month|older than)\b/i.test(lower);
  if (!isRefinement) return cur;
  // When the follow-up names its own scope ("Only on D drive", "Only on D."),
  // drop the previous request's scope phrase so the newer, narrower scope wins
  // instead of the stale one (eg "on my PC"). Otherwise keep the previous text.
  let base = prev;
  if (OWN_SCOPE_RE.test(cur)) {
    for (const strip of PREV_SCOPE_STRIPS) {
      base = base.replace(strip, '');
    }
  }
  const cleaned = base.replace(/[.!?]+$/, '').replace(/\s{2,}/g, ' ').trim();
  return `${cleaned} ${cur}`;
}

/**
 * Parse a natural-language request into a typed intent.
 * `ctx` provides current directory / selection / drives for resolution.
 */
export function parseIntent(rawText: string, ctx?: AgentContext): ParsedIntent {
  const raw = rawText.trim();
  if (!raw) {
    return { kind: 'clarify', explanation: 'Please describe what you would like me to do.', confidence: 'low' };
  }
  const lower = raw.toLowerCase();
  // Resolve WHERE the operation runs first (folder / drive / whole PC).
  const scope = parseScope(raw, ctx);
  // For whole-PC scans the root is unknown up front — the search_pc tool
  // enumerates the real drives at execution time, so no rootDir is set.
  const rootDir = scope.type === 'this_pc' ? undefined : scope.rootDir;
  const criteriaRoot = rootDir ?? ctx?.currentDir ?? os.homedir();

  // Source resolution for actions: previous result set when referenced
  // ("those / the selected ones / the largest one / it"), else the selection.
  const resultSet = resolveResultSet(raw, ctx);
  const actionSources = resultSet ? resultSet.map((e) => e.path) : (ctx?.selectedFiles ?? []);

  // ---- Compound find-then-act -----------------------------------------
  // "Find all ZIP files larger than 500 MB and move them to D:\\Archive" and
  // "Delete the old installers" — search first, mutate only after results are
  // shown and confirmed. Must run BEFORE the plain action handlers so a
  // criteria-driven delete/move is never treated as a bare selection action.
  const compound = parseFindAndAct(raw, ctx);
  if (compound) return compound;

  // ---- Unified Share / Send To ----------------------------------------
  const shareIntent = parseShareIntent(raw, ctx);
  if (shareIntent) return shareIntent;

  // ---- Phase 19: personal file memory ---------------------------------
  // "remember this folder as Projects" / "remember this file as Resume" →
  // save a memory with the REAL current folder / selected file. Never invents
  // a path: no current context → memory is saved without a path, and the
  // agent says so honestly.
  if (/\bremember\b/i.test(lower) && /\bas\s+/i.test(lower)) {
    const as = raw.match(/\bas\s+["']?([a-z0-9][a-z0-9 _.-]{1,60})["']?[.!?]?$/i);
    const label = as ? as[1].trim() : '';
    if (!label) {
      return { kind: 'clarify', explanation: 'What label should I remember? Say it like "Remember this folder as Projects".', confidence: 'low' };
    }
    const folderCmd = /\bfolder\b|\bdirectory\b/i.test(raw);
    const fileCmd = /\bfile\b|\bpath\b|\bthis\b|\bit\b|\bthe\s+selected\b/i.test(raw);
    const memPath = folderCmd && !fileCmd
      ? ctx?.currentDir
      : ctx?.selectedFiles?.[0] ?? ctx?.currentDir ?? undefined;
    return {
      kind: 'memory_add',
      scope,
      memoryLabel: label,
      targetPath: memPath,
      explanation: memPath
        ? `Remember "${label}" as ${memPath}.`
        : `Remember "${label}" (no current folder/file selected — saved without a path).`,
      confidence: memPath ? 'high' : 'medium'
    };
  }

  // "show my remembered files" / "list my memories" → real memory list.
  if (/\b(?:show|list|view|what(?:'s| is)? in)\b/i.test(lower) && /\b(?:memor(?:y|ies)|remembered)\b/i.test(lower)) {
    return { kind: 'memory_list', scope, explanation: 'List your saved file memories.', confidence: 'high' };
  }

  // "forget my resume" / "delete the memory resume" → remove by label. The
  // unique-match rule is enforced in the main process (ambiguity is reported,
  // never guessed). Must run before the plain delete handler so "forget …"
  // can never be treated as a filesystem delete.
  if (/\bforget\b/i.test(lower)) {
    const target = lower
      .replace(/\bforget\b/gi, ' ')
      .replace(/\b(?:my|the|this|that|a|an|memory|memories|remembered|file memory)\b/gi, ' ')
      .replace(/[.!?]+/g, '')
      .trim();
    if (target) {
      return { kind: 'memory_remove', scope, memoryLabel: target, explanation: `Forget the memory "${target}".`, confidence: 'medium' };
    }
    return { kind: 'clarify', explanation: 'Which memory should I forget? Tell me its label (eg "forget my resume").', confidence: 'low' };
  }

  // ---- Recycle Bin -----------------------------------------------------
  // "Empty the Recycle Bin" → irreversible, confirmation-gated.
  if (/\bempty\b[\s\S]*\brecycle\s+bin\b/i.test(lower)) {
    return {
      kind: 'empty_recycle_bin',
      scope,
      explanation: 'Empty the Windows Recycle Bin. Every item is permanently deleted — this requires explicit confirmation.',
      confidence: 'high'
    };
  }
  // "Show my recycle bin" / "what is in the recycle bin?" → real OS list.
  if (
    /\brecycle\s+bin\b/i.test(raw) &&
    !/\brestore\b/i.test(lower) &&
    /\b(?:show|list|what|view|open|contents?|in|my|empty)\b/i.test(lower)
  ) {
    return { kind: 'list_recycle_bin', scope, explanation: 'List the current contents of the Windows Recycle Bin.', confidence: 'high' };
  }

  // ---- Phase 17: AI Vision ---------------------------------------------
  // "analyze this image", "what is in this image?", "use vision on this file"
  // → resolve a REAL file (selection / result set), then run only if a vision
  // provider is configured; otherwise the tool reports not-configured honestly.
  const isVisionRequest =
    (/\banalyze\b/i.test(lower) && (/\bvision\b/i.test(lower) || /\b(?:image|screenshot|picture|photo|preview|file)\b/.test(lower))) ||
    /\bwhat('?s| is)?\s+in\s+(?:this|the)\s+(?:image|screenshot|picture|photo)\b/i.test(lower) ||
    /\buse\s+vision\s+on\b/i.test(lower);
  if (isVisionRequest) {
    const visionTarget = resolveResultSet(raw, ctx);
    const vPath = visionTarget?.[0]?.path ?? ctx?.selectedFiles?.[0] ?? undefined;
    return {
      kind: 'vision_analyze',
      scope,
      targetPath: vPath,
      targetPaths: visionTarget ? visionTarget.map((e) => e.path) : undefined,
      explanation: vPath
        ? `Analyze ${vPath} with AI Vision — runs only when a vision provider is configured, otherwise reports not configured honestly.`
        : 'AI Vision analysis — runs only when a vision provider is configured.',
      confidence: vPath ? 'medium' : 'low'
    };
  }

  // ---- Action intents ------------------------------------------------
  if (/permanently\s+delete|delete\s+.{0,24}?permanently|erase\s+(permanently|forever)|bypass(ing)? (the )?recycle bin/.test(lower) && !/find|search/.test(lower)) {
    return {
      kind: 'permanent_delete',
      scope,
      targetPaths: actionSources.length > 0 ? actionSources : undefined,
      explanation:
        'Permanent deletion skips the Recycle Bin and cannot be undone. This requires explicit confirmation.',
      confidence: 'medium'
    };
  }
  // "recycle" is a delete synonym, but never when the user says "restore …
  // from the recycle bin" — that is a restore request, not a deletion.
  if (/\b(?:delete|remove|trash|recycle)\b/.test(lower) && !/find|search/.test(lower) && !/\brestore\b/.test(lower)) {
    return {
      kind: 'delete',
      scope,
      targetPaths: actionSources.length > 0 ? actionSources : undefined,
      explanation:
        'I will move the selected items to the Recycle Bin (reversible) with your confirmation.',
      confidence: 'medium'
    };
  }
  // "compress / zip these files" → create a ZIP archive of the selection.
  // Bare "zip" alone must NOT match ("find zip files" is a search).
  if (/\bcompress\b|\bzip\s+(?:these|them|it|this|up|the\s+(?:selected\s+)?files?)/i.test(lower) && !/\b(unzip|extract)\b/.test(lower)) {
    return {
      kind: 'compress',
      scope,
      targetPaths: actionSources.length > 0 ? actionSources : undefined,
      explanation:
        actionSources.length > 0
          ? `Compress ${actionSources.length} item(s) into a ZIP archive.`
          : 'I can compress selected files into a ZIP archive.',
      confidence: actionSources.length > 0 ? 'high' : 'low'
    };
  }
  // "extract / unzip this archive" → extract the selected ZIP.
  if (/\b(extract|unzip)\b/.test(lower)) {
    const selected = ctx?.selectedFiles?.[0];
    const zipTarget = selected && /\.zip$/i.test(selected) ? selected : undefined;
    return {
      kind: 'extract',
      scope,
      targetPath: zipTarget,
      explanation:
        zipTarget
          ? `Extract the selected archive to the current folder.`
          : 'I can extract a selected ZIP archive. Select a .zip file first.',
      confidence: zipTarget ? 'high' : 'low'
    };
  }
  if (hasActionWords(raw, ['rename'])) {
    return { kind: 'rename', scope, explanation: 'I can rename files when you tell me the new name.', confidence: 'low' };
  }
  const create = parseCreateFolder(raw, ctx);
  if (create) return create;
  if (/\bmove\b|\btransfer\b|\bput\b|\bplace\b/i.test(lower)) {
    const move = parseMove(raw, ctx);
    if (move) return move;
    return {
      kind: 'clarify',
      explanation: 'I need to know the destination folder before moving files.',
      confidence: 'low'
    };
  }
  // Note: only a literal "copy" request — "duplicate" as a verb means
  // copy, but "find duplicate files" is an analysis request handled below.
  if (/\bcopy\b/.test(lower)) {
    return {
      kind: 'copy_files',
      scope,
      targetPaths: actionSources.length > 0 ? actionSources : undefined,
      explanation: 'I can copy files to a destination you specify.',
      confidence: 'low'
    };
  }
  // "Organize my Downloads." → analyze + propose category moves; nothing is
  // moved until the plan is approved.
  if (/\borganize\b/.test(lower)) {
    return {
      kind: 'organize',
      scope,
      explanation:
        scope.type === 'this_pc'
          ? 'I can propose organizing a folder by category — tell me which folder (eg "Organize my Downloads").'
          : 'Analyze the folder, propose moving files into category folders (Pictures, Videos, Music, Documents, Archives), and wait for your confirmation before changing anything.',
      confidence: 'medium'
    };
  }

  // "Open my Downloads." / "Open D:\\Projects" — navigation to a real location.
  if (/^open\b/i.test(raw)) {
    // "open the folder containing this file" → parent directory of the
    // selected file, never a guessed location.
    if (/\b(?:folder|directory)\s+containing\s+(?:this|the|that)\s+file\b|\bfolder\s+of\s+this\s+file\b/i.test(raw)) {
      const selected = ctx?.selectedFiles?.[0];
      if (selected) {
        const parent = selected.replace(/[\\/][^\\/]*$/, '');
        if (parent && parent !== selected) {
          return {
            kind: 'open_folder',
            scope,
            targetPath: parent,
            explanation: `Open the folder containing the selected file: ${parent}.`,
            confidence: 'high'
          };
        }
      }
    }
    const target = parseLocation(raw, ctx);
    if (!target) {
      // "Open it." / "Open the largest one." → open the previous result.
      const set = resolveResultSet(raw, ctx);
      if (set && set.length > 0) {
        const entry = largestOf(set);
        return {
          kind: 'open_file',
          scope,
          targetPath: entry.path,
          explanation: `Open ${entry.name}.`,
          confidence: 'high'
        };
      }
      return {
        kind: 'clarify',
        explanation: 'I need a folder or drive to open. For example: "Open my Downloads" or "Open D:\\Projects".',
        confidence: 'low'
      };
    }
    return {
      kind: 'open_folder',
      scope,
      targetPath: target,
      explanation: `Open ${target}.`,
      confidence: 'high'
    };
  }

  // "Show me where they are" / "Where is it?" → open the folder containing
  // the previous result(s). Plain location questions ("Where is report.pdf?")
  // fall through to search.
  if (/\bwhere\b[\s\S]*\b(?:is|are|were)\b|\bshow me where\b|\bopen location\b/i.test(lower)) {
    const set =
      resolveResultSet(raw, ctx) ??
      (ctx?.previousResults && ctx.previousResults.length > 0 ? ctx.previousResults : null);
    if (
      set &&
      set.length > 0 &&
      /\b(they|them|those|these|it|the results?|the (?:selected|previous|matching|found) (?:files?|items?|ones)|the (?:items?|ones))\b/i.test(raw)
    ) {
      const entry = largestOf(set);
      const parent = entry.path.replace(/[\\/][^\\/]*$/, '');
      if (parent && parent !== entry.path) {
        return {
          kind: 'open_location',
          scope,
          targetPath: parent,
          explanation: `Open the folder containing ${entry.name}: ${parent}.`,
          confidence: 'high'
        };
      }
    }
  }

  // "Restore everything / all items / these from the Recycle Bin" → restore
  // EVERY item currently in the bin. Real discovery happens at execution time
  // (list → restore each) so no item is ever invented.
  if (/\brestore\b/.test(lower) && /\b(?:all|everything|these|them|those|every\s+item|all\s+items)\b/.test(lower)) {
    return {
      kind: 'restore',
      scope,
      restoreAll: true,
      explanation: 'Restore every item currently in the Windows Recycle Bin to its original location.',
      confidence: 'high'
    };
  }

  // "Restore report.pdf from the Recycle Bin" → real OS restore.
  if (/\brestore\b/.test(lower)) {
    const m = raw.match(/\brestore\s+(?:the\s+)?(.+?)\s*(?:from\s+the\s+recycle\s+bin)?\s*[.!?]?$/i);
    const name = m && m[1] ? m[1].trim() : '';
    const plausible =
      name.length > 0 &&
      name.length <= 120 &&
      (/^".+"$|^'.+'$/.test(name) || /\.\w{1,8}$/.test(name) || /^\S+$/.test(name));
    if (!plausible) {
      return {
        kind: 'clarify',
        explanation: 'Which item would you like to restore from the Recycle Bin? Tell me its name (eg "Restore report.pdf").',
        confidence: 'low'
      };
    }
    return {
      kind: 'restore',
      scope,
      targetName: name.replace(/^["']|["']$/g, ''),
      explanation: `Restore "${name}" from the Recycle Bin to its original location.`,
      confidence: 'high'
    };
  }

  // ---- Phase 8: content search ---------------------------------------
  // "Find PDFs mentioning Kubernetes", "documents about database migration",
  // "search for files that mention X". Only fires on explicit content words so
  // a plain name search ("find the AWS report") stays a filename search.
  // Dedicated capture BEFORE the generic name query, so "for"/"the" can never
  // hijack the phrase: "Search for files that mention database migration" →
  // "database migration", "Find PDFs mentioning Kubernetes" → "Kubernetes".
  const contentCapture = raw.match(
    /\b(?:mention(?:ing|s|ed)?|that\s+(?:mention|say|talk\s+about)|(?:talking|speaking)\s+about|about)\s+["']?([a-z0-9][a-z0-9 _.-]{1,60})["']?/i
  );
  const docNoun = /\b(?:pdfs?|documents?|docs?|files?|texts?|contents?|archives?|reports?|articles?|presentations?|slides?|notes?)\b/i;
  const isContentRequest =
    /\bmention(?:ing|s|ed)?\b|\bthat\s+mention(?:s|ed)?\b|\btalking\s+about\b|\bspeaking\s+about\b|\bcontain(?:ing|s)?\s+the\s+(?:word|text|phrase)\b/i.test(raw) ||
    (docNoun.test(raw) && /\babout\b/i.test(raw) && contentCapture !== null);
  if (isContentRequest && /find|search|show|list|get|look for/i.test(raw)) {
    const phrase = contentCapture ? contentCapture[1].replace(/[.!?;:,]+$/, '').trim() : null;
    const fallback = phrase
      ? null
      : raw
          .replace(/\b(?:find|search|show|list|get|look\s+for)\b/gi, ' ')
          .replace(/\b(?:pdfs?|documents?|files?|texts?|contents?|the|a|an|that)\b/gi, ' ')
          .replace(/\.[a-z0-9]{1,8}\b/gi, ' ')
          .replace(/[.!?;:,]+/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 60);
    const query = (phrase || fallback || '').trim();
    if (query) {
      return {
        kind: 'content_search',
        scope,
        criteria: {
          query,
          ext: parseExtension(raw) ?? undefined
        },
        explanation: 'Search the local content index for files whose text matches. Builds the index incrementally for the selected scope.',
        confidence: 'high'
      };
    }
    // No usable phrase — fall through to the generic search below.
  }

  // ---- Analysis intents ----------------------------------------------
  // Whole-PC scans carry no fixed root (the *_pc tools enumerate drives at
  // execution time); everything else resolves to the scope root.
  const analysisRoot = scope.type === 'this_pc' ? undefined : criteriaRoot;
  if (/duplicate/.test(lower)) {
    return {
      kind: 'find_duplicates',
      scope,
      criteria: { rootDir: analysisRoot },
      explanation:
        scope.type === 'this_pc'
          ? 'Scan every drive for duplicate files by size and content.'
          : 'Scan for duplicate files by size and content.',
      confidence: 'high'
    };
  }
  if (/empty (folder|directory|dir)s?/.test(lower)) {
    return {
      kind: 'find_empty_folders',
      scope,
      criteria: { rootDir: analysisRoot },
      explanation: 'Find folders that contain no files.',
      confidence: 'high'
    };
  }
  // Drive-level space questions run before folder-level ones: "How much space
  // is free?" is about drives, not a folder. Folder-specific phrases ("space
  // is this folder using", "taking space in Downloads") fall through below.
  if (/disk usage|drive (capacity|space|usage)|free space on|drive.*full|space left|space is free|how much space (is )?free|how much (space|storage) (is )?left/.test(lower) && !/folder|downloads|documents|pictures|videos|music|desktop/.test(lower)) {
    return {
      kind: 'disk_usage',
      scope,
      explanation: 'Report disk usage for the available drives.',
      confidence: 'high'
    };
  }
  if (/how much (space|storage)|folder (size|stats)|space is .* using|size of (the )?(folder|downloads)|taking space|using (up )?space|what'?s (?:using|taking) (?:up )?space|where'?s (?:all the )?space/.test(lower)) {
    return {
      kind: 'folder_stats',
      scope,
      criteria: { rootDir: analysisRoot },
      explanation: 'Measure the space used by a folder.',
      confidence: 'high'
    };
  }
  // Phase 21: "Every Sunday analyze Downloads" → automation DRAFT (approval
  // required before scheduling — never silently created).
  const dayMatch = lower.match(/\bevery\s+(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i);
  if (dayMatch && /\b(analyze|scan|clean|cleanup|report|check|review)\b/i.test(lower)) {
    const home = os.homedir();
    const folderMatch = lower.match(/\b(analyze|scan|clean|cleanup|report|check|review)\s+(?:the\s+|my\s+)?(downloads|documents|pictures|videos|music|desktop)\b/i);
    const folder = folderMatch?.[2]?.toLowerCase() ?? 'downloads';
    const folderPath = folder === 'downloads' ? path.join(home, 'Downloads') : path.join(home, folder.charAt(0).toUpperCase() + folder.slice(1));
    return {
      kind: 'schedule_automation',
      scope,
      targetPath: folderPath,
      targetName: dayMatch[1].toLowerCase(), // weekday, eg "sunday" → 0
      memoryLabel: folder, // folder label for display
      explanation: `Draft a weekly ${folder} analysis automation (report-only, every ${dayMatch[1]}). Requires approval before scheduling.`,
      confidence: 'high'
    };
  }
  if (/disk usage|drive (capacity|space|usage)|free space on|drive.*full|space left/.test(lower)) {
    return {
      kind: 'disk_usage',
      scope,
      explanation: 'Report disk usage for the available drives.',
      confidence: 'high'
    };
  }
  if (/clean|cleanup|safely be cleaned|junk|clutter|fix (my |the )?storage/.test(lower)) {
    return {
      kind: 'cleanup',
      scope,
      criteria: { rootDir: analysisRoot },
      explanation: 'Find large, temporary, old and empty items that are safe cleanup candidates.',
      confidence: 'high'
    };
  }
  if (/largest folders|folders consuming|top folders|biggest folders|folders.*most space/.test(lower)) {
    return {
      kind: 'find_largest_folders',
      scope,
      criteria: { rootDir: analysisRoot },
      explanation: 'Find the folders consuming the most space.',
      confidence: 'high'
    };
  }
  if (/haven'?t opened|not (been )?(opened|modified|touched)|old files|older than|stale|unused/.test(lower)) {
    return {
      kind: 'find_old_files',
      scope,
      criteria: { rootDir: analysisRoot },
      explanation: 'Find files that have not been modified recently.',
      confidence: 'high'
    };
  }
  if (/\brecent(ly)? (files|modified|opened)\b|\bopened recently\b|\bfind (the )?recent\b/.test(lower)) {
    return {
      kind: 'find_recent_files',
      scope,
      criteria: { rootDir: analysisRoot },
      explanation: 'Find recently modified files.',
      confidence: 'high'
    };
  }
  if (/larger? than|bigger than|at least .*(mb|gb|tb)|large (videos|files|folders)/.test(lower)) {
    return {
      kind: 'find_large_files',
      scope,
      criteria: {
        rootDir: analysisRoot,
        minSize: parseSize(raw) ?? 100 * 1024 * 1024,
        // Combined type + size: "videos larger than 500 MB" → ext filter too.
        ext: parseExtension(raw) ?? undefined
      },
      explanation: 'Find large files by size.',
      confidence: 'high'
    };
  }
  // ---- Generic search -------------------------------------------------
  const criteria = buildCriteriaFromText(raw, scope, ctx);
  return {
    kind: 'search',
    scope,
    criteria,
    explanation: 'Search the filesystem for matching files.',
    confidence:
      criteria.ext || criteria.query || criteria.minModified || criteria.maxModified || criteria.minSize !== undefined || criteria.maxSize !== undefined
        ? 'high'
        : 'medium'
  };
}
