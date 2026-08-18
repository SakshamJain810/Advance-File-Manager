// ---------------------------------------------------------------------------
// Centralized natural-language file categories.
//
// Single source of truth for how words like "videos", "spreadsheets" or
// "archives" map to real file extensions. The intent parser consumes this so
// the mapping never scatters through the codebase. Categories are plain data —
// no I/O, no Electron — so this module is fully unit-testable.
// ---------------------------------------------------------------------------

export interface FileCategory {
  key: string;
  label: string;
  /** Extensions WITHOUT the leading dot. */
  extensions: string[];
  /** Extra natural-language words that map to this category. */
  aliases?: string[];
}

/**
 * Raster image extensions the thumbnail pipeline can render as data URLs.
 * Shared by the main-process thumbnail module and the renderer's icon
 * fallback check so the two never drift apart.
 */
export const RASTER_IMAGE_EXTS: string[] = ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'ico'];

export const FILE_CATEGORIES: FileCategory[] = [
  {
    key: 'video',
    label: 'Videos',
    extensions: ['mp4', 'mkv', 'avi', 'mov', 'wmv', 'flv', 'webm', 'm4v', 'mpg', 'mpeg']
  },
  {
    key: 'image',
    label: 'Images',
    extensions: ['jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp', 'svg', 'tiff', 'heic', 'raw'],
    aliases: ['pictures', 'photos']
  },
  {
    key: 'audio',
    label: 'Audio',
    extensions: ['mp3', 'wav', 'flac', 'aac', 'ogg', 'm4a', 'wma', 'opus'],
    aliases: ['music', 'songs']
  },
  {
    key: 'document',
    label: 'Documents',
    extensions: ['pdf', 'doc', 'docx', 'txt', 'md', 'rtf', 'odt', 'pages'],
    aliases: ['word', 'docs', 'text']
  },
  {
    key: 'spreadsheet',
    label: 'Spreadsheets',
    extensions: ['xlsx', 'xls', 'csv'],
    aliases: ['excel', 'sheets']
  },
  {
    key: 'presentation',
    label: 'Presentations',
    extensions: ['ppt', 'pptx'],
    aliases: ['powerpoint', 'slides']
  },
  {
    key: 'archive',
    label: 'Archives',
    extensions: ['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz', 'iso'],
    aliases: ['compressed', 'zips']
  },
  {
    key: 'application',
    label: 'Applications',
    extensions: ['exe', 'msi', 'apk'],
    aliases: ['installers', 'apps', 'programs']
  },
  {
    key: 'code',
    label: 'Code',
    extensions: ['ts', 'tsx', 'js', 'jsx', 'py', 'java', 'c', 'h', 'cpp', 'go', 'rs', 'rb', 'html', 'css', 'json', 'yml', 'yaml', 'sql'],
    aliases: ['source', 'scripts', 'dev']
  }
];

/** Lookup a category by its key. */
export function categoryByKey(key: string): FileCategory | undefined {
  return FILE_CATEGORIES.find((c) => c.key === key);
}

/** Primary (representative) extension for a category, used as a search filter. */
export function primaryExtension(category: FileCategory): string {
  return category.extensions[0];
}

/**
 * Match a natural-language word to a category. Accepts the category label,
 * its key and its aliases (all case-insensitive, singular/plural tolerant).
 */
export function categoryForWord(word: string): FileCategory | null {
  const lower = word.trim().toLowerCase();
  for (const cat of FILE_CATEGORIES) {
    const words = [cat.key, cat.label, ...(cat.aliases ?? [])];
    for (const w of words) {
      if (new RegExp(`^${escapeRegex(w)}s?$`, 'i').test(lower)) return cat;
    }
  }
  return null;
}

/** Find the category an extension belongs to (without dot), if any. */
export function categoryForExtension(ext: string): FileCategory | null {
  const lower = ext.trim().toLowerCase().replace(/^\./, '');
  for (const cat of FILE_CATEGORIES) {
    if (cat.extensions.includes(lower)) return cat;
  }
  return null;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
