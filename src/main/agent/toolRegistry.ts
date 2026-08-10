import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type {
  AnalyticsResult,
  CleanupResult,
  FileEntry,
  OperationResult,
  PreviewData,
  SearchOptions,
  SearchResult
} from '../../shared/types';
import type {
  ActivitySummary,
  DiskUsage,
  DriveInfo,
  DuplicateGroup,
  FileTypeSlice,
  FolderSize,
  FolderStats,
  ToolDefinition,
  ToolName,
  ToolResult
} from '../../shared/agentTypes';
import * as fileOps from '../fileOps';
import { search as searchEngine } from '../search';
import { analyzeDirectory, findCleanupCandidates } from '../analytics';
import { readPreview as previewReader } from '../preview';
import * as drivesApi from '../drives';
import * as intelligenceApi from './intelligence';

// ---------------------------------------------------------------------------
// Typed tool registry.
// The agent NEVER calls filesystem APIs directly — it can only execute tools
// registered here. Every executor delegates to an existing service (fileOps,
// search, analytics, preview, intelligence, drives) which in turn goes through
// the same IPC-validated main-process safety layer used by the UI.
// ---------------------------------------------------------------------------

export interface ToolDeps {
  listDirectory(dir: string): Promise<OperationResult<FileEntry[]>>;
  renameEntry(p: string, newName: string): Promise<OperationResult<string>>;
  copyEntries(sources: string[], destDir: string): Promise<OperationResult<{ pasted: string[] }>>;
  moveEntries(sources: string[], destDir: string): Promise<OperationResult<{ pasted: string[] }>>;
  deleteEntries(paths: string[]): Promise<OperationResult>;
  duplicateEntries(paths: string[]): Promise<OperationResult<{ created: string[] }>>;
  search(options: SearchOptions): Promise<OperationResult<SearchResult>>;
  analyzeDirectory(dir: string): Promise<OperationResult<AnalyticsResult>>;
  findCleanupCandidates(dir: string): Promise<OperationResult<CleanupResult>>;
  readPreview(p: string): Promise<OperationResult<PreviewData>>;
  getDrives(): Promise<DriveInfo[]>;
  getDiskUsage(p: string): Promise<DiskUsage | null>;
  folderStats(dir: string): Promise<FolderStats>;
  largestFiles(dir: string, n?: number): Promise<FileEntry[]>;
  recentFiles(dir: string, n?: number): Promise<FileEntry[]>;
  extensionDistribution(dir: string): Promise<FileTypeSlice[]>;
  largestFolders(dir: string, n?: number): Promise<{ folders: FolderSize[]; truncated: boolean }>;
  oldFiles(dir: string, days?: number): Promise<FileEntry[]>;
  tempFiles(dir: string): Promise<FileEntry[]>;
  emptyFolders(dir: string): Promise<FileEntry[]>;
  duplicateCandidates(dir: string): Promise<DuplicateGroup[]>;
  activitySummary(dir: string): Promise<ActivitySummary>;
  /** Opens a path with the OS default app; resolves with '' on success. */
  shellOpen(p: string): Promise<string>;
}

export type ToolExecutor = (args: Record<string, unknown>) => Promise<ToolResult>;

interface RegisteredTool {
  definition: ToolDefinition;
  executor: ToolExecutor;
}

export function createDefaultDeps(): ToolDeps {
  return {
    listDirectory: (dir) => fileOps.listDirectory(dir),
    renameEntry: (p, newName) => fileOps.renameEntry(p, newName),
    copyEntries: (sources, destDir) => fileOps.copyEntries(sources, destDir),
    moveEntries: (sources, destDir) => fileOps.moveEntries(sources, destDir),
    deleteEntries: (paths) => fileOps.deleteEntries(paths),
    duplicateEntries: (paths) => fileOps.duplicateEntries(paths),
    search: (options) => searchEngine(options),
    analyzeDirectory: (dir) => analyzeDirectory(dir),
    findCleanupCandidates: (dir) => findCleanupCandidates(dir),
    readPreview: (p) => previewReader(p),
    getDrives: () => drivesApi.getDrives(),
    getDiskUsage: (p) => drivesApi.getDiskUsage(p),
    folderStats: (dir) => intelligenceApi.folderStats(dir),
    largestFiles: (dir, n) => intelligenceApi.largestFiles(dir, n),
    recentFiles: (dir, n) => intelligenceApi.recentFiles(dir, n),
    extensionDistribution: (dir) => intelligenceApi.extensionDistribution(dir),
    largestFolders: (dir, n) => intelligenceApi.largestFolders(dir, n),
    oldFiles: (dir, days) => intelligenceApi.oldFiles(dir, days),
    tempFiles: (dir) => intelligenceApi.tempFiles(dir),
    emptyFolders: (dir) => intelligenceApi.emptyFolders(dir),
    duplicateCandidates: (dir) => intelligenceApi.duplicateCandidates(dir),
    activitySummary: (dir) => intelligenceApi.activitySummary(dir),
    shellOpen: (p) => {
      // Lazy require so the registry stays testable outside Electron.
      try {
        // `require` is safe here: toolRegistry has no Electron imports at
        // module scope, so vitest can run it without Electron installed.
        const { shell } = require('electron') as { shell: { openPath(p: string): Promise<string> } };
        return shell.openPath(p);
      } catch {
        return Promise.resolve('Opening files is unavailable in this environment.');
      }
    }
  };
}

export class ToolRegistry {
  private tools = new Map<ToolName, RegisteredTool>();

  register(definition: ToolDefinition, executor: ToolExecutor): void {
    this.tools.set(definition.name, { definition, executor });
  }

  get(name: ToolName): ToolDefinition | undefined {
    return this.tools.get(name)?.definition;
  }

  has(name: ToolName): boolean {
    return this.tools.has(name);
  }

  list(): ToolDefinition[] {
    return [...this.tools.values()].map((t) => t.definition);
  }

  listNames(): ToolName[] {
    return [...this.tools.keys()];
  }

  /**
   * Validate args against the tool's schema. Returns an error message or null.
   */
  validateArgs(name: ToolName, args: Record<string, unknown>): string | null {
    const tool = this.tools.get(name);
    if (!tool) return `Unknown tool: ${name}`;
    if (typeof args !== 'object' || args === null) return 'Arguments must be an object.';
    for (const spec of tool.definition.argsSchema) {
      const v = args[spec.name];
      if (v === undefined || v === null || v === '') {
        if (spec.required) return `Missing required argument "${spec.name}".`;
        continue;
      }
      switch (spec.type) {
        case 'string':
          if (typeof v !== 'string') return `Argument "${spec.name}" must be a string.`;
          break;
        case 'string[]':
          if (!Array.isArray(v) || !v.every((x) => typeof x === 'string')) {
            return `Argument "${spec.name}" must be an array of strings.`;
          }
          break;
        case 'number':
          if (typeof v !== 'number' || !Number.isFinite(v)) return `Argument "${spec.name}" must be a number.`;
          break;
        case 'boolean':
          if (typeof v !== 'boolean') return `Argument "${spec.name}" must be a boolean.`;
          break;
      }
    }
    return null;
  }

  async execute(name: ToolName, args: Record<string, unknown>): Promise<ToolResult> {
    const tool = this.tools.get(name);
    if (!tool) return { tool: name, ok: false, error: `Unknown tool: ${name}`, durationMs: 0 };
    const invalid = this.validateArgs(name, args);
    if (invalid) return { tool: name, ok: false, error: invalid, durationMs: 0 };
    const started = Date.now();
    try {
      const result = await tool.executor(args);
      return { ...result, durationMs: Date.now() - started };
    } catch (err) {
      return {
        tool: name,
        ok: false,
        error: err instanceof Error ? err.message : 'Unknown tool execution error.',
        durationMs: Date.now() - started
      };
    }
  }
}

// ---------------------------------------------------------------------------
// Tool definitions + executors
// ---------------------------------------------------------------------------

type SearchFilter = (m: FileEntry) => boolean;

async function runSearchFiltered(
  toolName: ToolName,
  deps: ToolDeps,
  options: SearchOptions,
  filter: SearchFilter,
  limit: number
): Promise<ToolResult> {
  const res = await deps.search({ ...options, query: options.query ?? '', limit: 2000 });
  if (!res.ok || !res.data) {
    return { tool: toolName, ok: false, error: res.error ?? 'Search failed.', durationMs: 0 };
  }
  const matches = res.data.matches.filter(filter).sort((a, b) => b.size - a.size).slice(0, limit);
  return { tool: toolName, ok: true, data: { ...res.data, matches, totalFound: matches.length, truncated: res.data.truncated }, durationMs: 0 };
}

const def = (name: ToolName, description: string, category: ToolDefinition['category'], risk: ToolDefinition['risk'], argsSchema: ToolDefinition['argsSchema']): ToolDefinition => ({
  name,
  description,
  category,
  risk,
  argsSchema
});

function buildRegistry(deps: ToolDeps): ToolRegistry {
  const registry = new ToolRegistry();

  const str = (name: string, description: string, required = true) => ({ name, type: 'string' as const, required, description });
  const strList = (name: string, description: string) => ({ name, type: 'string[]' as const, required: true, description });
  const num = (name: string, description: string, required = false) => ({ name, type: 'number' as const, required, description });

  // ---------- Read / analysis ----------
  registry.register(
    def('list_directory', 'List the entries in a directory.', 'read', 'read', [str('path', 'Directory to list')]),
    async (args) => {
      const res = await deps.listDirectory(args.path as string);
      return { tool: 'list_directory', ...res, durationMs: 0 };
    }
  );

  registry.register(
    def('get_file_info', 'Get size, kind and modified time for a path.', 'read', 'read', [str('path', 'Path to inspect')]),
    async (args) => {
      try {
        const st = await fsp.stat(args.path as string);
        return {
          tool: 'get_file_info',
          ok: true,
          data: {
            path: args.path,
            name: path.basename(args.path as string),
            kind: st.isDirectory() ? 'directory' : 'file',
            size: st.size,
            modified: st.mtimeMs
          },
          durationMs: 0
        };
      } catch (err) {
        return { tool: 'get_file_info', ok: false, error: err instanceof Error ? err.message : 'Stat failed.', durationMs: 0 };
      }
    }
  );

  registry.register(
    def('search_files', 'Search for files by name across a directory tree.', 'read', 'read', [
      str('rootDir', 'Root directory to search'),
      str('query', 'Name substring to match', false),
      num('limit', 'Max results')
    ]),
    async (args) => {
      const res = await deps.search({
        rootDir: args.rootDir as string,
        query: (args.query as string) ?? '',
        includeFiles: true,
        limit: (args.limit as number) ?? 200
      });
      return { tool: 'search_files', ...res, durationMs: 0 };
    }
  );

  registry.register(
    def('search_by_extension', 'Search for files with a specific extension.', 'read', 'read', [
      str('rootDir', 'Root directory to search'),
      str('ext', 'Extension without dot, eg "pdf"'),
      str('query', 'Optional name substring', false),
      num('limit', 'Max results')
    ]),
    async (args) => {
      const res = await deps.search({
        rootDir: args.rootDir as string,
        query: (args.query as string) ?? '',
        ext: args.ext as string,
        includeFiles: true,
        limit: (args.limit as number) ?? 200
      });
      return { tool: 'search_by_extension', ...res, durationMs: 0 };
    }
  );

  registry.register(
    def('search_by_size', 'Search for files within a size range.', 'read', 'read', [
      str('rootDir', 'Root directory to search'),
      num('minSize', 'Minimum size in bytes'),
      num('maxSize', 'Maximum size in bytes'),
      num('limit', 'Max results')
    ]),
    async (args) => {
      const minSize = args.minSize as number | undefined;
      const maxSize = args.maxSize as number | undefined;
      return runSearchFiltered(
        'search_by_size',
        deps,
        { rootDir: args.rootDir as string, query: '' },
        (m) => (minSize === undefined || m.size >= minSize) && (maxSize === undefined || m.size <= maxSize),
        (args.limit as number) ?? 200
      );
    }
  );

  registry.register(
    def('search_by_date', 'Search for files modified within a time window.', 'read', 'read', [
      str('rootDir', 'Root directory to search'),
      num('minModified', 'Earliest modified timestamp (ms)'),
      num('maxModified', 'Latest modified timestamp (ms)'),
      num('limit', 'Max results')
    ]),
    async (args) => {
      const minModified = args.minModified as number | undefined;
      const maxModified = args.maxModified as number | undefined;
      return runSearchFiltered(
        'search_by_date',
        deps,
        { rootDir: args.rootDir as string, query: '' },
        (m) => (minModified === undefined || m.modified >= minModified) && (maxModified === undefined || m.modified <= maxModified),
        (args.limit as number) ?? 200
      );
    }
  );

  registry.register(
    def('get_folder_stats', 'Measure size, file and folder counts for a directory.', 'read', 'read', [str('path', 'Folder to measure')]),
    async (args) => {
      const stats = await deps.folderStats(args.path as string);
      return { tool: 'get_folder_stats', ok: true, data: stats, durationMs: 0 };
    }
  );

  registry.register(
    def('get_disk_usage', 'Report capacity, used and free space for a path or all drives.', 'read', 'read', [str('path', 'Path or drive root (optional)', false)]),
    async (args) => {
      const p = (args.path as string) || os.homedir();
      const usage = await deps.getDiskUsage(p);
      if (!usage) return { tool: 'get_disk_usage', ok: false, error: `Could not read disk usage for ${p}.`, durationMs: 0 };
      return { tool: 'get_disk_usage', ok: true, data: usage, durationMs: 0 };
    }
  );

  registry.register(
    def('find_duplicates', 'Find duplicate files by size and content hash.', 'read', 'read', [str('rootDir', 'Directory to scan')]),
    async (args) => {
      const groups = await deps.duplicateCandidates(args.rootDir as string);
      const totalDuplicates = groups.reduce((a, g) => a + (g.files.length - 1), 0);
      const totalSize = groups.reduce((a, g) => a + g.totalSize, 0);
      return {
        tool: 'find_duplicates',
        ok: true,
        data: { rootDir: args.rootDir, groups, totalDuplicates, totalSize },
        durationMs: 0
      };
    }
  );

  registry.register(
    def('find_large_files', 'Find the largest files in a directory tree.', 'read', 'read', [
      str('rootDir', 'Directory to scan'),
      num('minSize', 'Minimum size in bytes'),
      str('ext', 'Optional extension filter, eg "mp4"', false),
      num('limit', 'Max results')
    ]),
    async (args) => {
      const minSize = (args.minSize as number) ?? 50 * 1024 * 1024;
      const ext = (args.ext as string | undefined)?.toLowerCase();
      const files = (await deps.largestFiles(args.rootDir as string, 200))
        .filter((f) => f.size >= minSize)
        .filter((f) => !ext || f.name.toLowerCase().endsWith(`.${ext}`))
        .slice(0, (args.limit as number) ?? 20);
      return { tool: 'find_large_files', ok: true, data: { files, minSize, ext: ext ?? null }, durationMs: 0 };
    }
  );

  registry.register(
    def('find_largest_folders', 'Find the folders consuming the most space.', 'read', 'read', [
      str('rootDir', 'Directory to scan'),
      num('limit', 'Max results')
    ]),
    async (args) => {
      const { folders } = await deps.largestFolders(args.rootDir as string, (args.limit as number) ?? 10);
      return { tool: 'find_largest_folders', ok: true, data: { folders }, durationMs: 0 };
    }
  );

  registry.register(
    def('find_old_files', 'Find files not modified in N days.', 'read', 'read', [
      str('rootDir', 'Directory to scan'),
      num('days', 'Age threshold in days')
    ]),
    async (args) => {
      const files = await deps.oldFiles(args.rootDir as string, (args.days as number) ?? 180);
      return { tool: 'find_old_files', ok: true, data: { files, days: (args.days as number) ?? 180 }, durationMs: 0 };
    }
  );

  registry.register(
    def('find_empty_folders', 'Find folders containing no files.', 'read', 'read', [str('rootDir', 'Directory to scan')]),
    async (args) => {
      const folders = await deps.emptyFolders(args.rootDir as string);
      return { tool: 'find_empty_folders', ok: true, data: { folders }, durationMs: 0 };
    }
  );

  registry.register(
    def('preview_file', 'Preview a file (text or image) safely.', 'read', 'read', [str('path', 'File to preview')]),
    async (args) => {
      const res = await deps.readPreview(args.path as string);
      return { tool: 'preview_file', ...res, durationMs: 0 };
    }
  );

  registry.register(
    def('get_recent_files', 'Find the most recently modified files.', 'read', 'read', [
      str('rootDir', 'Directory to scan'),
      num('limit', 'Max results')
    ]),
    async (args) => {
      const files = await deps.recentFiles(args.rootDir as string, (args.limit as number) ?? 20);
      return { tool: 'get_recent_files', ok: true, data: { files }, durationMs: 0 };
    }
  );

  registry.register(
    def('find_cleanup_candidates', 'Find large, temp, old and empty items safe for cleanup.', 'read', 'read', [str('rootDir', 'Directory to scan')]),
    async (args) => {
      const res = await deps.findCleanupCandidates(args.rootDir as string);
      return { tool: 'find_cleanup_candidates', ...res, durationMs: 0 };
    }
  );

  // ---------- Actions ----------
  registry.register(
    def('create_folder', 'Create a new folder.', 'action', 'low', [
      str('path', 'Parent directory'),
      str('name', 'Folder name')
    ]),
    async (args) => {
      const parent = args.path as string;
      const name = (args.name as string).trim();
      const invalid = fileOps.validateNewName(name);
      if (invalid) return { tool: 'create_folder', ok: false, error: invalid, durationMs: 0 };
      const dest = path.join(parent, name);
      await fsp.mkdir(dest, { recursive: false });
      return { tool: 'create_folder', ok: true, data: { created: dest }, durationMs: 0 };
    }
  );

  registry.register(
    def('rename', 'Rename a file or folder.', 'action', 'medium', [
      str('path', 'Current path'),
      str('newName', 'New name')
    ]),
    async (args) => {
      const res = await deps.renameEntry(args.path as string, args.newName as string);
      return { tool: 'rename', ...res, durationMs: 0 };
    }
  );

  registry.register(
    def('copy', 'Copy files or folders to a destination.', 'action', 'medium', [
      strList('sources', 'Paths to copy'),
      str('destinationDir', 'Destination directory')
    ]),
    async (args) => {
      const res = await deps.copyEntries(args.sources as string[], args.destinationDir as string);
      return { tool: 'copy', ...res, durationMs: 0 };
    }
  );

  registry.register(
    def('move', 'Move files or folders to a destination.', 'action', 'high', [
      strList('sources', 'Paths to move'),
      str('destinationDir', 'Destination directory')
    ]),
    async (args) => {
      const res = await deps.moveEntries(args.sources as string[], args.destinationDir as string);
      return { tool: 'move', ...res, durationMs: 0 };
    }
  );

  registry.register(
    def('delete', 'Permanently delete files or folders.', 'action', 'destructive', [strList('paths', 'Paths to delete')]),
    async (args) => {
      const res = await deps.deleteEntries(args.paths as string[]);
      return { tool: 'delete', ...res, durationMs: 0 };
    }
  );

  registry.register(
    def('duplicate', 'Duplicate files or folders with unique names.', 'action', 'medium', [strList('paths', 'Paths to duplicate')]),
    async (args) => {
      const res = await deps.duplicateEntries(args.paths as string[]);
      return { tool: 'duplicate', ...res, durationMs: 0 };
    }
  );

  registry.register(
    def('open_file', 'Open a file with the default application.', 'action', 'low', [str('path', 'File to open')]),
    async (args) => {
      const err = await deps.shellOpen(args.path as string);
      return err ? { tool: 'open_file', ok: false, error: err, durationMs: 0 } : { tool: 'open_file', ok: true, data: { opened: args.path }, durationMs: 0 };
    }
  );

  registry.register(
    def('open_folder', 'Open a folder in the system file explorer.', 'action', 'low', [str('path', 'Folder to open')]),
    async (args) => {
      const err = await deps.shellOpen(args.path as string);
      return err ? { tool: 'open_folder', ok: false, error: err, durationMs: 0 } : { tool: 'open_folder', ok: true, data: { opened: args.path }, durationMs: 0 };
    }
  );

  // ---------- System / navigation ----------
  registry.register(
    def('list_drives', 'List available drives with capacity and free space.', 'system', 'read', []),
    async () => {
      const drives = await deps.getDrives();
      return { tool: 'list_drives', ok: true, data: { drives }, durationMs: 0 };
    }
  );

  registry.register(
    def('get_home_directory', 'Get the current user home directory.', 'system', 'read', []),
    async () => ({ tool: 'get_home_directory', ok: true, data: { home: os.homedir() }, durationMs: 0 })
  );

  registry.register(
    def('resolve_path', 'Resolve a relative path against a base directory.', 'system', 'read', [
      str('path', 'Path to resolve'),
      str('base', 'Base directory (defaults to home)', false)
    ]),
    async (args) => {
      const base = (args.base as string) || os.homedir();
      const resolved = path.resolve(base, args.path as string);
      return { tool: 'resolve_path', ok: true, data: { resolved }, durationMs: 0 };
    }
  );

  return registry;
}

export function createDefaultRegistry(deps: ToolDeps = createDefaultDeps()): ToolRegistry {
  return buildRegistry(deps);
}

