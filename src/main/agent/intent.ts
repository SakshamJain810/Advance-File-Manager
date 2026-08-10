import * as os from 'node:os';
import * as path from 'node:path';
import type { AgentContext } from '../../shared/agentTypes';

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
  | 'move_files'
  | 'copy_files'
  | 'rename'
  | 'delete'
  | 'clarify'
  | 'unsupported';

export interface ParsedIntent {
  kind: IntentKind;
  criteria?: SearchCriteria;
  /** Resolved destination / target path for actions. */
  targetPath?: string;
  targetName?: string;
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

const EXT_BY_CATEGORY: Record<string, string[]> = {
  video: ['mp4', 'mkv', 'avi', 'mov', 'wmv', 'flv', 'webm', 'm4v', 'mpg', 'mpeg'],
  image: ['jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp', 'svg', 'tiff', 'heic', 'raw'],
  audio: ['mp3', 'wav', 'flac', 'aac', 'ogg', 'm4a', 'wma', 'opus'],
  music: ['mp3', 'wav', 'flac', 'aac', 'ogg', 'm4a', 'wma', 'opus'],
  document: ['pdf', 'doc', 'docx', 'txt', 'md', 'rtf', 'odt', 'pages'],
  pdf: ['pdf'],
  archive: ['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz', 'iso'],
  excel: ['xlsx', 'xls', 'csv'],
  word: ['docx', 'doc'],
  powerpoint: ['pptx', 'ppt'],
  code: ['ts', 'tsx', 'js', 'jsx', 'py', 'java', 'c', 'h', 'cpp', 'go', 'rs', 'rb', 'html', 'css', 'json', 'yml', 'yaml', 'sql']
};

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

function parseLocation(raw: string, ctx: AgentContext | undefined): string | null {
  // Full drive path first: "D:\Projects", "D:/Projects"
  const fullPath = raw.match(/\b([a-z]):[\\/]([a-z0-9 _\\/-]{1,120})/i);
  if (fullPath) {
    const letter = fullPath[1].toUpperCase();
    const rest = fullPath[2].replace(/[\\/]+/g, '\\');
    return `${letter}:\\${rest}`;
  }
  // Drive letter: "on D:", "in D drive", "D drive", "d:" anywhere
  const drive = raw.match(/\b([a-z])\s*:\s*\\?|\b([a-z])\s+drive\b/i);
  if (drive) {
    const letter = (drive[1] ?? drive[2]).toUpperCase();
    return `${letter}:\\`;
  }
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
  // category words (video, image, pdf, excel, …)
  for (const [category, exts] of Object.entries(EXT_BY_CATEGORY)) {
    if (new RegExp(`\\b${category}s?\\b`, 'i').test(lower)) {
      return exts[0];
    }
  }
  return null;
}

function parseNameQuery(raw: string): string | null {
  const m = raw.match(/(?:containing|named|about|related to|matching|for)\s+["']?([a-z0-9][a-z0-9 _-]{1,60})["']?/i);
  return m ? m[1].trim() : null;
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
  // Only an explicit move/transfer request — never a passive "in <folder>"
  // inside a search phrase like "find PDFs in D drive".
  if (!/\bmove\b|\btransfer\b/i.test(raw)) return null;
  const destMatch = raw.match(/\b(?:to|into)\s+(.+)$/i);
  if (!destMatch) return null;
  const dest = parseLocation(destMatch[1], ctx);
  if (!dest) {
    return {
      kind: 'clarify',
      explanation: 'I need to know the destination folder before moving files.',
      confidence: 'low'
    };
  }
  const selected = ctx?.selectedFiles ?? [];
  return {
    kind: 'move_files',
    targetPath: dest,
    explanation:
      selected.length > 0
        ? `Move ${selected.length} selected item(s) to ${dest}.`
        : `Move files to ${dest}.`,
    confidence: selected.length > 0 ? 'high' : 'medium'
  };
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

  // ---- Action intents ------------------------------------------------
  if (/delete|remove|trash/.test(lower) && !/find|search/.test(lower)) {
    return {
      kind: 'delete',
      explanation:
        'Deletion is destructive. I will only delete with explicit confirmation and explicit paths.',
      confidence: 'medium'
    };
  }
  if (hasActionWords(raw, ['rename'])) {
    return { kind: 'rename', explanation: 'I can rename files when you tell me the new name.', confidence: 'low' };
  }
  const create = parseCreateFolder(raw, ctx);
  if (create) return create;
  if (/\bmove\b|\btransfer\b/i.test(lower)) {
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
    return { kind: 'copy_files', explanation: 'I can copy files to a destination you specify.', confidence: 'low' };
  }
  if (/\borganize\b/.test(lower)) {
    return {
      kind: 'unsupported',
      explanation:
        'Automatic organization is not available yet. I can find duplicates, large files or cleanup candidates for you instead.',
      confidence: 'low'
    };
  }

  // ---- Analysis intents ----------------------------------------------
  if (/duplicate/.test(lower)) {
    return {
      kind: 'find_duplicates',
      criteria: { rootDir: parseLocation(raw, ctx) ?? ctx?.currentDir ?? os.homedir() },
      explanation: 'Scan for duplicate files by size and content.',
      confidence: 'high'
    };
  }
  if (/empty (folder|directory|dir)s?/.test(lower)) {
    return {
      kind: 'find_empty_folders',
      criteria: { rootDir: parseLocation(raw, ctx) ?? ctx?.currentDir ?? os.homedir() },
      explanation: 'Find folders that contain no files.',
      confidence: 'high'
    };
  }
  if (/how much (space|storage)|folder (size|stats)|space is .* using|size of (the )?(folder|downloads)/.test(lower)) {
    return {
      kind: 'folder_stats',
      criteria: { rootDir: parseLocation(raw, ctx) ?? ctx?.currentDir ?? os.homedir() },
      explanation: 'Measure the space used by a folder.',
      confidence: 'high'
    };
  }
  if (/disk usage|drive (capacity|space|usage)|free space on|drive.*full|space left/.test(lower)) {
    return {
      kind: 'disk_usage',
      explanation: 'Report disk usage for the available drives.',
      confidence: 'high'
    };
  }
  if (/clean|cleanup|safely be cleaned|junk|clutter/.test(lower)) {
    return {
      kind: 'cleanup',
      criteria: { rootDir: parseLocation(raw, ctx) ?? ctx?.currentDir ?? os.homedir() },
      explanation: 'Find large, temporary, old and empty items that are safe cleanup candidates.',
      confidence: 'high'
    };
  }
  if (/largest folders|folders consuming|top folders|biggest folders|folders.*most space/.test(lower)) {
    return {
      kind: 'find_largest_folders',
      criteria: { rootDir: parseLocation(raw, ctx) ?? ctx?.currentDir ?? os.homedir() },
      explanation: 'Find the folders consuming the most space.',
      confidence: 'high'
    };
  }
  if (/haven'?t opened|not (been )?(opened|modified|touched)|old files|older than|stale|unused/.test(lower)) {
    return {
      kind: 'find_old_files',
      criteria: { rootDir: parseLocation(raw, ctx) ?? ctx?.currentDir ?? os.homedir() },
      explanation: 'Find files that have not been modified recently.',
      confidence: 'high'
    };
  }
  if (/\brecent(ly)? (files|modified|opened)\b|\bopened recently\b|\bfind (the )?recent\b/.test(lower)) {
    return {
      kind: 'find_recent_files',
      criteria: { rootDir: parseLocation(raw, ctx) ?? ctx?.currentDir ?? os.homedir() },
      explanation: 'Find recently modified files.',
      confidence: 'high'
    };
  }
  if (/larger? than|bigger than|at least .*(mb|gb|tb)|large (videos|files|folders)/.test(lower)) {
    return {
      kind: 'find_large_files',
      criteria: {
        rootDir: parseLocation(raw, ctx) ?? ctx?.currentDir ?? os.homedir(),
        minSize: parseSize(raw) ?? 100 * 1024 * 1024,
        // Combined type + size: "videos larger than 500 MB" → ext filter too.
        ext: parseExtension(raw) ?? undefined
      },
      explanation: 'Find large files by size.',
      confidence: 'high'
    };
  }
  // ---- Generic search -------------------------------------------------
  const criteria: SearchCriteria = {
    rootDir: parseLocation(raw, ctx) ?? ctx?.currentDir ?? os.homedir()
  };
  const ext = parseExtension(raw);
  if (ext) criteria.ext = ext;
  const query = parseNameQuery(raw);
  if (query) criteria.query = query;
  const time = parseTime(raw);
  if (time.minModified) criteria.minModified = time.minModified;
  if (time.maxModified) criteria.maxModified = time.maxModified;
  if (/\b(folder|directory)s?\b/i.test(lower)) criteria.includeDirs = true;

  return {
    kind: 'search',
    criteria,
    explanation: 'Search the filesystem for matching files.',
    confidence: ext || query || time.minModified || time.maxModified ? 'high' : 'medium'
  };
}
