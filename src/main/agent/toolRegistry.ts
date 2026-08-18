import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type {
  AnalyticsResult,
  CleanupCandidate,
  CleanupResult,
  FileEntry,
  FileProperties,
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
  ToolResult,
  VisionInput,
  VisionResult
} from '../../shared/agentTypes';
import type { FileMemoryEntry, MemoryType } from '../../shared/memoryTypes';
import * as fileOps from '../fileOps';
import { search as searchEngine, type SearchHooks } from '../search';
import { analyzeDirectory, findCleanupCandidates } from '../analytics';
import { readPreview as previewReader } from '../preview';
import * as drivesApi from '../drives';
import * as intelligenceApi from './intelligence';
import * as fileInfo from '../fileInfo';
import * as zipApi from '../zip';
import * as winIntegration from '../winIntegration';
import * as recycleBinApi from '../recycleBin';
import * as shareSendToApi from '../shareSendTo';
import type { ShareExecutionResult } from '../../shared/shareTypes';
import * as oneDriveApi from '../oneDrive';
import type { OneDriveRoot } from '../oneDrive';
import * as contentIndexApi from '../contentIndex';
import type { ContentSearchResult } from '../../shared/types';
import { analyzeVision as analyzeVisionApi } from './vision';
import { addMemory as addMemoryApi, listMemory as listMemoryApi, removeMemoryByLabel as removeMemoryByLabelApi } from '../fileMemory';
import * as automationApi from '../automation';
import { firstProtectedPath } from './safety';
import { firstLockedPathMessage } from '../vault/vaultGuard';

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
  search(options: SearchOptions, hooks?: SearchHooks): Promise<OperationResult<SearchResult>>;
  searchContent(query: string, limit?: number): Promise<OperationResult<ContentSearchResult>>;
  /** Real OneDrive root(s) of the current user (empty when none configured). */
  getOneDriveRoots(): Promise<OneDriveRoot[]>;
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
  // ---------- Phase 4: real file management ----------
  trashEntries(paths: string[]): Promise<OperationResult<{ moved: string[]; failed: { path: string; error: string }[] }>>;
  getFileProperties(p: string): Promise<OperationResult<FileProperties>>;
  hashFileSha256(p: string): Promise<OperationResult<string>>;
  createZip(sources: string[], destZip: string): Promise<OperationResult<string>>;
  extractZip(zipPath: string, destDir: string): Promise<OperationResult<{ extracted: number; skipped: string[] }>>;
  openWithDialog(p: string): Promise<{ ok: boolean; error?: string }>;
  createShortcut(targetPath: string, destDir: string, name: string): Promise<{ ok: boolean; error?: string; created?: string }>;
  // ---------- Phase 5: Recycle Bin agent operations ----------
  /** Restore an item from the Recycle Bin; resolves with the restored path. */
  restoreRecycleBinItem(name: string, originalPath?: string): Promise<OperationResult<string>>;
  listRecycleBin(): Promise<OperationResult<{ name: string; originalPath: string; size: number; dateDeleted: number | null; isFolder: boolean }[]>>;
  /** Permanently empty the Recycle Bin (irreversible — agent-gated). */
  emptyRecycleBin(): Promise<OperationResult>;
  // ---------- Phase 17: AI Vision ----------
  /** Analyze through the registered vision provider (honest not-configured). */
  analyzeVision(input: VisionInput): Promise<VisionResult>;
  // ---------- Phase 19: personal file memory ----------
  addMemory(input: { type: MemoryType; label: string; path?: string | null; note?: string }): Promise<OperationResult<FileMemoryEntry>>;
  listMemory(): Promise<OperationResult<FileMemoryEntry[]>>;
  removeMemoryByLabel(label: string): Promise<OperationResult>;
  // ---------- Phase 21: automation draft → approval → schedule ----------
  createAutomation(input: { name: string; description?: string; trigger: { kind: 'weekly'; day: number; at: string }; action: 'analyze' | 'cleanup_report'; scopeDir: string; policy?: 'report_only' | 'propose_actions' }): Promise<OperationResult<{ id: string; name: string; trigger: unknown; action: string; scopeDir: string }>>;
  // ---------- Phase 5.2: unified Share / Send To ----------
  /** Resolve a destination query against the REAL registry and execute it. */
  shareSendTo(destinationQuery: string, paths: string[]): Promise<OperationResult<ShareExecutionResult>>;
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
    search: (options, hooks) => searchEngine(options, hooks),
    getOneDriveRoots: () => oneDriveApi.discoverOneDriveRoots(),
    searchContent: (query, limit) => contentIndexApi.searchContent(query, limit),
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
    },
    trashEntries: (paths) => fileOps.trashEntries(paths),
    getFileProperties: (p) => fileInfo.getFileProperties(p),
    hashFileSha256: (p) => fileInfo.hashFileSha256(p),
    createZip: (sources, destZip) => zipApi.createZip(sources.map((p) => ({ path: p, arcName: p.split(/[\\/]+/).pop() ?? p })), destZip),
    extractZip: (zipPath, destDir) => zipApi.extractZip(zipPath, destDir),
    openWithDialog: (p) => winIntegration.openWithDialog(p),
    createShortcut: (targetPath, destDir, name) => winIntegration.createShortcut(targetPath, destDir, name),
    restoreRecycleBinItem: (name, originalPath) => recycleBinApi.restoreRecycleBinItem(name, originalPath),
    listRecycleBin: () => recycleBinApi.listRecycleBin(),
    emptyRecycleBin: () => recycleBinApi.emptyRecycleBin(),
    analyzeVision: (input) => analyzeVisionApi(input),
    addMemory: (input) => addMemoryApi(input),
    listMemory: () => listMemoryApi(),
    removeMemoryByLabel: (label) => removeMemoryByLabelApi(label),
    createAutomation: (input) => automationApi.createAutomation(input),
    shareSendTo: (destinationQuery, paths) => shareSendToApi.resolveAndExecuteDestination(destinationQuery, paths)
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
    // Security: locked vault items are never readable or mutable by any agent
    // tool, even through rename/move/descendant paths. Locked content is not
    // on disk, so most tools would fail anyway — this returns the honest
    // "locked" answer and guarantees no accidental bypass.
    const locked = await firstLockedPathMessage(args);
    if (locked) {
      return { tool: name, ok: false, error: locked, durationMs: 0 };
    }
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

// The orchestrator installs a shared search context (cancellation signal +
// progress callback) before executing a search tool and clears it after. The
// engine is single-flight inside the orchestrator, so a module-level slot is
// safe: executors forward it into the traversal for cooperative cancellation
// and real progress events. Search tools called outside the agent (direct IPC)
// simply run with no context.
let activeSearchCtx: SearchHooks | null = null;

export function setActiveSearchCtx(ctx: SearchHooks | null): void {
  activeSearchCtx = ctx;
}

export function getActiveSearchCtx(): SearchHooks | undefined {
  return activeSearchCtx ?? undefined;
}

const def = (name: ToolName, description: string, category: ToolDefinition['category'], risk: ToolDefinition['risk'], argsSchema: ToolDefinition['argsSchema']): ToolDefinition => ({
  name,
  description,
  category,
  risk,
  argsSchema
});

/** True when a directory does not exist (used to propose creating it). */
async function destinationMissing(dir: string): Promise<boolean> {
  try {
    return !(await fsp.stat(dir)).isDirectory();
  } catch {
    return true;
  }
}

/**
 * Structured failure with a safe, confirmation-gated recovery: create the
 * missing destination folder, then the orchestrator retries the failed step.
 */
function missingDestinationResult(tool: ToolName, destDir: string): ToolResult {
  return {
    tool,
    ok: false,
    error: `Destination does not exist: ${destDir}`,
    recovery: {
      tool: 'create_folder',
      args: { path: path.dirname(destDir), name: path.basename(destDir) },
      label: `Create "${path.basename(destDir)}"`,
      description: `The destination folder ${destDir} does not exist. Create it so the operation can be retried?`
    },
    durationMs: 0
  };
}

/**
 * Run a move/copy per source so each failure is reported honestly instead of
 * the whole batch aborting on the first error. Returns structured partial
 * results: ok=true when at least one item succeeded (failures are listed), so
 * the report says "8 succeeded, 2 failed" rather than a blanket "move failed".
 */
async function runBulk(
  op: 'move' | 'copy',
  sources: string[],
  destDir: string,
  deps: ToolDeps
): Promise<ToolResult> {
  const tool: ToolName = op;
  const done: string[] = [];
  const failed: { path: string; error: string }[] = [];
  for (const src of sources) {
    const res = op === 'move' ? await deps.moveEntries([src], destDir) : await deps.copyEntries([src], destDir);
    if (!res.ok || !res.data) {
      failed.push({ path: src, error: res.error ?? 'Operation failed.' });
      continue;
    }
    done.push(...res.data.pasted);
  }
  const ok = done.length > 0 || failed.length === 0;
  return {
    tool,
    ok,
    data: {
      operation: op,
      sourceCount: sources.length,
      destination: destDir,
      pasted: done,
      failed
    },
    error: failed.length > 0 ? `${failed.length} item(s) failed: ${failed[0].error}` : undefined,
    durationMs: 0
  };
}

function buildRegistry(deps: ToolDeps): ToolRegistry {
  const registry = new ToolRegistry();

  const str = (name: string, description: string, required = true) => ({ name, type: 'string' as const, required, description });
  const strList = (name: string, description: string, required = true) => ({ name, type: 'string[]' as const, required, description });
  const num = (name: string, description: string, required = false) => ({ name, type: 'number' as const, required, description });
  const bool = (name: string, description: string, required = false) => ({ name, type: 'boolean' as const, required, description });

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
      const res = await deps.search(
        {
          rootDir: args.rootDir as string,
          query: (args.query as string) ?? '',
          includeFiles: true,
          limit: (args.limit as number) ?? 200
        },
        getActiveSearchCtx()
      );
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
      const res = await deps.search(
        {
          rootDir: args.rootDir as string,
          query: (args.query as string) ?? '',
          ext: args.ext as string,
          includeFiles: true,
          limit: (args.limit as number) ?? 200
        },
        getActiveSearchCtx()
      );
      return { tool: 'search_by_extension', ...res, durationMs: 0 };
    }
  );

  registry.register(
    def('search_by_size', 'Search for files within a size range (optionally an extension).', 'read', 'read', [
      str('rootDir', 'Root directory to search'),
      num('minSize', 'Minimum size in bytes'),
      num('maxSize', 'Maximum size in bytes'),
      str('ext', 'Extension filter, eg "mp4"', false),
      num('limit', 'Max results')
    ]),
    async (args) => {
      // Filters are applied natively during traversal (no post-filtering, so
      // the real totalFound is counted across the whole scope and the display
      // limit never truncates the count).
      const res = await deps.search(
        {
          rootDir: args.rootDir as string,
          query: '',
          ext: (args.ext as string | undefined) ?? '',
          minSize: args.minSize as number | undefined,
          maxSize: args.maxSize as number | undefined,
          includeFiles: true,
          limit: (args.limit as number) ?? 200
        },
        getActiveSearchCtx()
      );
      return { tool: 'search_by_size', ...res, durationMs: 0 };
    }
  );

  registry.register(
    def('search_by_date', 'Search for files modified within a time window (optionally an extension).', 'read', 'read', [
      str('rootDir', 'Root directory to search'),
      num('minModified', 'Earliest modified timestamp (ms)'),
      num('maxModified', 'Latest modified timestamp (ms)'),
      str('ext', 'Extension filter, eg "exe"', false),
      num('limit', 'Max results')
    ]),
    async (args) => {
      const res = await deps.search(
        {
          rootDir: args.rootDir as string,
          query: '',
          ext: (args.ext as string | undefined) ?? '',
          minModified: args.minModified as number | undefined,
          maxModified: args.maxModified as number | undefined,
          includeFiles: true,
          limit: (args.limit as number) ?? 200
        },
        getActiveSearchCtx()
      );
      return { tool: 'search_by_date', ...res, durationMs: 0 };
    }
  );

  registry.register(
    def('search_content', 'Refresh the local content index for a scope, then search file CONTENTS (text, code, Office docs, PDFs) for a phrase. Returns matches with snippets explaining why each matched.', 'read', 'read', [
      str('rootDir', 'Scope to index + search'),
      str('query', 'Phrase to find in file contents'),
      num('limit', 'Max results')
    ]),
    async (args) => {
      const rootDir = args.rootDir as string;
      // Read-only incremental build for the scope; protected system dirs are
      // excluded inside the indexer. Then search WITHIN that scope so results
      // never bleed in from other indexed roots.
      const built = await contentIndexApi.rebuildIndex(rootDir);
      if (!built.ok || !built.data) {
        return { tool: 'search_content', ok: false, error: built.error ?? 'Could not build the content index.', durationMs: 0 };
      }
      const res = await contentIndexApi.searchContent(args.query as string, (args.limit as number) ?? 50, rootDir);
      if (!res.ok || !res.data) return { tool: 'search_content', ...res, durationMs: 0 };
      // Flatten matches into FileEntry-compatible items carrying the why-note.
      const entries = res.data.matches.map((m) => ({
        name: m.name,
        path: m.path,
        kind: 'file' as const,
        size: m.size,
        modified: m.modified,
        note: `Matched "${m.matchedTerms.join(' "')}" — ${m.snippet}`
      }));
      return {
        tool: 'search_content',
        ok: true,
        data: {
          matches: entries,
          totalFound: res.data.totalFound,
          indexSize: res.data.indexSize,
          truncated: res.data.truncated,
          indexedFiles: built.data.files
        },
        durationMs: 0
      };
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

  // ---------- Whole-PC search (one controlled traversal across all accessible
  // roots: every drive + the real OneDrive roots of the current user). ----------
  registry.register(
    def('search_pc', 'Search across all accessible drives (and the real OneDrive roots) in one controlled traversal and aggregate the matches.', 'read', 'read', [
      str('query', 'Name substring to match', false),
      str('ext', 'Extension filter, eg "pdf"', false),
      num('minSize', 'Minimum size in bytes', false),
      num('maxSize', 'Maximum size in bytes', false),
      num('minModified', 'Earliest modified timestamp (ms)', false),
      num('maxModified', 'Latest modified timestamp (ms)', false),
      num('limit', 'Max total results')
    ]),
    async (args) => {
      const drives = await deps.getDrives();
      const available = drives.filter((d) => d.available);
      const skippedDrives = drives.filter((d) => !d.available).map((d) => d.label);
      const roots = available.map((d) => d.path);
      // Real OneDrive root(s) of the CURRENT user — discovered, never
      // hardcoded; empty when none configured. A failed discovery must never
      // fail the whole-PC search.
      let onedriveRoots: string[] = [];
      try {
        onedriveRoots = (await deps.getOneDriveRoots()).map((r) => r.path);
        roots.push(...onedriveRoots);
      } catch {
        // OneDrive discovery failed — continue with the drives only.
      }
      if (roots.length === 0) {
        // No accessible drive at all: honest empty result, never a fallback
        // to some unrelated folder.
        return {
          tool: 'search_pc',
          ok: true,
          data: {
            matches: [],
            totalFound: 0,
            hasMore: false,
            complete: true,
            cancelled: false,
            truncated: false,
            inaccessibleCount: 0,
            scannedItems: 0,
            scannedDirs: 0,
            roots: [],
            drivesSearched: [],
            skippedDrives,
            onedriveRootsSearched: []
          },
          durationMs: 0
        };
      }
      // Single traversal over every root with a shared realpath visited set:
      // overlapping roots (eg C:\ contains the OneDrive root) are never
      // double-counted, and the engine reports real totals + honest
      // complete/partial status. The cancellation signal + progress from the
      // orchestrator are forwarded into the traversal.
      const res = await deps.search(
        {
          roots,
          rootDir: roots[0],
          query: (args.query as string) ?? '',
          ext: (args.ext as string | undefined) ?? '',
          minSize: args.minSize as number | undefined,
          maxSize: args.maxSize as number | undefined,
          minModified: args.minModified as number | undefined,
          maxModified: args.maxModified as number | undefined,
          includeFiles: true,
          limit: (args.limit as number) ?? 200
        },
        getActiveSearchCtx()
      );
      if (!res.ok || !res.data) {
        return { tool: 'search_pc', ok: false, error: res.error ?? 'Search failed.', durationMs: 0 };
      }
      const d = res.data;
      return {
        tool: 'search_pc',
        ok: true,
        data: {
          matches: d.matches,
          totalFound: d.totalFound,
          hasMore: d.hasMore,
          complete: d.complete,
          cancelled: d.cancelled,
          truncated: d.truncated,
          inaccessibleCount: d.inaccessibleCount,
          scannedItems: d.scannedItems,
          scannedDirs: d.scannedDirs,
          roots: d.roots,
          drivesSearched: available.map((x) => x.label),
          skippedDrives,
          onedriveRootsSearched: onedriveRoots
        },
        durationMs: 0
      };
    }
  );

  registry.register(
    def('find_empty_folders_pc', 'Scan every accessible drive for empty folders and aggregate them.', 'read', 'read', [num('limit', 'Max results')]),
    async (args) => {
      const drives = await deps.getDrives();
      const available = drives.filter((d) => d.available);
      const searched: string[] = [];
      const skipped: string[] = [];
      const folders: FileEntry[] = [];
      for (const drive of available) {
        try {
          folders.push(...(await deps.emptyFolders(drive.path)));
          searched.push(drive.label);
        } catch {
          skipped.push(drive.label);
        }
      }
      const capped = folders.slice(0, (args.limit as number) ?? 200);
      return {
        tool: 'find_empty_folders_pc',
        ok: true,
        data: { folders: capped, drivesSearched: searched, skippedDrives: skipped },
        durationMs: 0
      };
    }
  );

  registry.register(
    def('find_largest_folders_pc', 'Scan every accessible drive for the folders consuming the most space.', 'read', 'read', [num('limit', 'Max results')]),
    async (args) => {
      const drives = await deps.getDrives();
      const available = drives.filter((d) => d.available);
      const searched: string[] = [];
      const skipped: string[] = [];
      const all: FolderSize[] = [];
      for (const drive of available) {
        try {
          const { folders } = await deps.largestFolders(drive.path, 50);
          all.push(...folders);
          searched.push(drive.label);
        } catch {
          skipped.push(drive.label);
        }
      }
      all.sort((a, b) => b.size - a.size);
      const capped = all.slice(0, (args.limit as number) ?? 10);
      return {
        tool: 'find_largest_folders_pc',
        ok: true,
        data: { folders: capped, drivesSearched: searched, skippedDrives: skipped },
        durationMs: 0
      };
    }
  );

  registry.register(
    def('find_cleanup_candidates_pc', 'Scan every accessible drive for cleanup candidates and aggregate them.', 'read', 'read', [num('limit', 'Max candidates')]),
    async (args) => {
      const drives = await deps.getDrives();
      const available = drives.filter((d) => d.available);
      const searched: string[] = [];
      const skipped: string[] = [];
      const candidates: CleanupCandidate[] = [];
      for (const drive of available) {
        try {
          const res = await deps.findCleanupCandidates(drive.path);
          if (!res.ok) {
            skipped.push(drive.label);
            continue;
          }
          searched.push(drive.label);
          if (res.data) candidates.push(...res.data.candidates);
        } catch {
          skipped.push(drive.label);
        }
      }
      const totalSize = candidates.reduce((a, c) => a + (c.size || 0), 0);
      const capped = candidates.slice(0, (args.limit as number) ?? 500);
      return {
        tool: 'find_cleanup_candidates_pc',
        ok: true,
        data: {
          candidates: capped,
          totalSize,
          drivesSearched: searched,
          skippedDrives: skipped
        },
        durationMs: 0
      };
    }
  );

  registry.register(
    def('find_duplicates_pc', 'Scan every accessible drive for duplicate files and aggregate the groups.', 'read', 'read', [num('limit', 'Max groups')]),
    async (args) => {
      const drives = await deps.getDrives();
      const available = drives.filter((d) => d.available);
      const searched: string[] = [];
      const skipped: string[] = [];
      const seen = new Set<string>();
      const groups: DuplicateGroup[] = [];
      for (const drive of available) {
        let driveGroups: DuplicateGroup[];
        try {
          driveGroups = await deps.duplicateCandidates(drive.path);
        } catch {
          skipped.push(drive.label);
          continue;
        }
        searched.push(drive.label);
        for (const g of driveGroups) {
          if (seen.has(g.hash)) continue;
          seen.add(g.hash);
          groups.push(g);
        }
      }
      groups.sort((a, b) => b.totalSize - a.totalSize);
      const capped = groups.slice(0, (args.limit as number) ?? 50);
      const totalDuplicates = capped.reduce((a, g) => a + (g.files.length - 1), 0);
      const totalSize = capped.reduce((a, g) => a + g.totalSize, 0);
      return {
        tool: 'find_duplicates_pc',
        ok: true,
        data: {
          groups: capped,
          totalDuplicates,
          totalSize,
          drivesSearched: searched,
          skippedDrives: skipped
        },
        durationMs: 0
      };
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
      const src = args.path as string;
      const blocked = firstProtectedPath([src]);
      if (blocked) {
        return {
          tool: 'rename',
          ok: false,
          error: `BLOCKED: ${blocked} is a protected system location and will never be renamed.`,
          durationMs: 0
        };
      }
      const res = await deps.renameEntry(src, args.newName as string);
      return { tool: 'rename', ...res, durationMs: 0 };
    }
  );

  registry.register(
    def('copy', 'Copy files or folders to a destination.', 'action', 'medium', [
      strList('sources', 'Paths to copy'),
      str('destinationDir', 'Destination directory')
    ]),
    async (args) => {
      const sources = args.sources as string[];
      const destDir = args.destinationDir as string;
      const blocked = firstProtectedPath(sources);
      if (blocked) {
        return {
          tool: 'copy',
          ok: false,
          error: `BLOCKED: ${blocked} is a protected system location and will never be copied.`,
          durationMs: 0
        };
      }
      const destMissing = await destinationMissing(destDir);
      if (destMissing) return missingDestinationResult('copy', destDir);
      return runBulk('copy', sources, destDir, deps);
    }
  );

  registry.register(
    def('move', 'Move files or folders to a destination.', 'action', 'high', [
      strList('sources', 'Paths to move'),
      str('destinationDir', 'Destination directory')
    ]),
    async (args) => {
      const sources = args.sources as string[];
      const destDir = args.destinationDir as string;
      const blocked = firstProtectedPath(sources);
      if (blocked) {
        return {
          tool: 'move',
          ok: false,
          error: `BLOCKED: ${blocked} is a protected system location and will never be moved.`,
          durationMs: 0
        };
      }
      const destMissing = await destinationMissing(destDir);
      if (destMissing) return missingDestinationResult('move', destDir);
      return runBulk('move', sources, destDir, deps);
    }
  );

  registry.register(
    def('delete', 'Permanently delete files or folders.', 'action', 'destructive', [strList('paths', 'Paths to delete')]),
    async (args) => {
      const paths = args.paths as string[];
      const blocked = firstProtectedPath(paths);
      if (blocked) {
        return {
          tool: 'delete',
          ok: false,
          error: `BLOCKED: ${blocked} is a protected system location and will never be deleted.`,
          durationMs: 0
        };
      }
      const res = await deps.deleteEntries(paths);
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

  // ---------- Phase 4: real file management ----------
  // Move to the Windows Recycle Bin (reversible). Never permanent.
  registry.register(
    def('trash', 'Move files or folders to the Recycle Bin (reversible).', 'action', 'high', [strList('paths', 'Paths to move to the Recycle Bin')]),
    async (args) => {
      const paths = args.paths as string[];
      const blocked = firstProtectedPath(paths);
      if (blocked) {
        return {
          tool: 'trash',
          ok: false,
          error: `BLOCKED: ${blocked} is a protected system location and will never be moved to the Recycle Bin.`,
          durationMs: 0
        };
      }
      const res = await deps.trashEntries(paths);
      return { tool: 'trash', ...res, durationMs: 0 };
    }
  );

  registry.register(
    def('compress_zip', 'Compress files or folders into a ZIP archive.', 'action', 'medium', [
      strList('sources', 'Paths to compress'),
      str('destZip', 'Destination .zip path')
    ]),
    async (args) => {
      const destZip = args.destZip as string;
      const destDir = path.dirname(destZip);
      const destMissing = await destinationMissing(destDir);
      if (destMissing) return missingDestinationResult('compress_zip', destDir);
      const res = await deps.createZip(args.sources as string[], destZip);
      return { tool: 'compress_zip', ...res, durationMs: 0 };
    }
  );

  registry.register(
    def('restore', 'Restore an item from the Windows Recycle Bin to its original location.', 'action', 'medium', [
      str('name', 'Name of the item to restore'),
      str('originalPath', 'Optional original folder to disambiguate', false)
    ]),
    async (args) => {
      const res = await deps.restoreRecycleBinItem(args.name as string, (args.originalPath as string | undefined) ?? undefined);
      return res.ok
        ? { tool: 'restore', ok: true, data: { name: args.name, restoredTo: res.data }, durationMs: 0 }
        : { tool: 'restore', ok: false, error: res.error, durationMs: 0 };
    }
  );

  registry.register(
    def('list_recycle_bin', 'List the current contents of the Windows Recycle Bin.', 'read', 'read', []),
    async () => {
      const res = await deps.listRecycleBin();
      return { tool: 'list_recycle_bin', ...res, durationMs: 0 };
    }
  );

  // Restore several items (or ALL items) from the Recycle Bin. Item discovery
  // is REAL — the tool lists the bin first and restores only what the OS
  // reports, so names are never invented. Partial failures are reported
  // honestly ("3 restored, 1 failed").
  registry.register(
    def('restore_items', 'Restore multiple items (or all items) from the Windows Recycle Bin to their original locations.', 'action', 'medium', [
      bool('all', 'Restore every item in the Recycle Bin', false),
      strList('names', 'Specific item names to restore', false)
    ]),
    async (args) => {
      const names = (args.names as string[] | undefined) ?? [];
      const all = args.all === true;
      if (!all && names.length === 0) {
        return { tool: 'restore_items', ok: false, error: 'No items specified to restore.', durationMs: 0 };
      }
      const list = await deps.listRecycleBin();
      if (!list.ok || !list.data) {
        return { tool: 'restore_items', ok: false, error: list.error ?? 'Could not read the Recycle Bin.', durationMs: 0 };
      }
      const targets = all ? list.data : list.data.filter((i) => names.includes(i.name));
      if (targets.length === 0) {
        return {
          tool: 'restore_items',
          ok: true,
          data: { restored: [], restoredCount: 0, failed: [], message: all ? 'The Recycle Bin is empty — nothing to restore.' : 'None of the named items are in the Recycle Bin.' },
          durationMs: 0
        };
      }
      const restored: string[] = [];
      const failed: { name: string; error: string }[] = [];
      for (const item of targets) {
        const res = await deps.restoreRecycleBinItem(item.name, item.originalPath || undefined);
        if (res.ok) restored.push(res.data ?? item.name);
        else failed.push({ name: item.name, error: res.error ?? 'restore failed' });
      }
      return {
        tool: 'restore_items',
        ok: failed.length === 0,
        data: { restored, restoredCount: restored.length, failed },
        error: failed.length > 0 ? `${failed.length} item(s) could not be restored (${failed[0].error}).` : undefined,
        durationMs: 0
      };
    }
  );

  registry.register(
    def('empty_recycle_bin', 'Permanently empty the Windows Recycle Bin (irreversible).', 'action', 'destructive', []),
    async () => {
      const res = await deps.emptyRecycleBin();
      return { tool: 'empty_recycle_bin', ...res, durationMs: 0 };
    }
  );

  // Phase 17: AI Vision — never fabricates analysis. When no provider is
  // configured the tool returns an honest not-configured failure so the user
  // sees the truth instead of a pretend result.
  registry.register(
    def('vision_analyze', 'Analyze an image/screenshot/file preview with AI Vision. Returns an honest not-configured state when no vision provider exists.', 'read', 'read', [
      str('path', 'File path to analyze', false)
    ]),
    async (args) => {
      const path = (args.path as string | undefined) ?? null;
      if (path) {
        try {
          await fsp.stat(path);
        } catch {
          return { tool: 'vision_analyze', ok: false, error: 'The file does not exist on disk.', durationMs: 0 };
        }
      }
      const res = await deps.analyzeVision({ type: 'file_preview', data: path ? { path } : {} });
      if (res.status === 'not_configured' || res.status === 'unavailable') {
        return {
          tool: 'vision_analyze',
          ok: false,
          error: res.error ?? 'AI Vision is not available on this system.',
          data: { status: res.status },
          durationMs: 0
        };
      }
      if (res.status === 'error') {
        return { tool: 'vision_analyze', ok: false, error: res.error ?? 'AI Vision analysis failed.', data: { status: 'error' }, durationMs: 0 };
      }
      return { tool: 'vision_analyze', ok: true, data: res, durationMs: 0 };
    }
  );

  // ---------- Phase 19: personal file memory ----------
  registry.register(
    def('memory_add', 'Save a personal file memory (label → real path, validated in the main process).', 'action', 'low', [
      str('label', 'User label, eg "AI projects"'),
      str('path', 'Real absolute path to remember', false)
    ]),
    async (args) => {
      const res = await deps.addMemory({
        type: 'location_hint',
        label: args.label as string,
        path: typeof args.path === 'string' && args.path ? args.path : null
      });
      return res.ok
        ? { tool: 'memory_add', ok: true, data: { entry: res.data }, durationMs: 0 }
        : { tool: 'memory_add', ok: false, error: res.error, durationMs: 0 };
    }
  );

  registry.register(
    def('memory_list', "List the user's saved personal file memories.", 'read', 'read', []),
    async () => {
      const res = await deps.listMemory();
      return { tool: 'memory_list', ...res, durationMs: 0 };
    }
  );

  registry.register(
    def('memory_remove', 'Forget a saved memory by its label (unique match required — ambiguity is reported, never guessed).', 'action', 'low', [
      str('label', 'Memory label to forget')
    ]),
    async (args) => {
      const res = await deps.removeMemoryByLabel(args.label as string);
      return res.ok
        ? { tool: 'memory_remove', ok: true, data: { removed: args.label }, durationMs: 0 }
        : { tool: 'memory_remove', ok: false, error: res.error, durationMs: 0 };
    }
  );

  // Phase 21: automation DRAFT → approval → schedule. The orchestrator gates
  // this step behind user confirmation, so nothing is ever scheduled silently.
  // Created report-only (analysis only — never auto-deletes).
  registry.register(
    def('create_automation', 'Create a weekly, report-only automation that analyzes a real folder (requires approval before scheduling).', 'action', 'medium', [
      num('day', 'Weekday 0=Sunday..6=Saturday'),
      str('at', 'Time HH:MM', false),
      str('scopeDir', 'Real folder to analyze'),
      str('action', "Automation action: 'analyze' or 'cleanup_report'", false)
    ]),
    async (args) => {
      const scopeDir = args.scopeDir as string;
      try {
        const st = await fsp.stat(scopeDir);
        if (!st.isDirectory()) {
          return { tool: 'create_automation', ok: false, error: `Not a folder: ${scopeDir}`, durationMs: 0 };
        }
      } catch {
        return { tool: 'create_automation', ok: false, error: `Folder does not exist: ${scopeDir}`, durationMs: 0 };
      }
      const res = await deps.createAutomation({
        name: `Weekly ${path.basename(scopeDir)} analysis`,
        description: `Report-only analysis of ${scopeDir} every week. Created by the Agent with approval.`,
        trigger: { kind: 'weekly', day: args.day as number, at: (args.at as string | undefined) ?? '09:00' },
        action: args.action === 'analyze' ? 'analyze' : 'cleanup_report',
        scopeDir,
        policy: 'report_only'
      });
      return res.ok
        ? { tool: 'create_automation', ok: true, data: { automation: res.data }, durationMs: 0 }
        : { tool: 'create_automation', ok: false, error: res.error, durationMs: 0 };
    }
  );

  registry.register(
    def('extract_zip', 'Extract a ZIP archive to a destination folder (path-traversal safe).', 'action', 'medium', [
      str('zipPath', 'ZIP archive to extract'),
      str('destDir', 'Destination folder')
    ]),
    async (args) => {
      const res = await deps.extractZip(args.zipPath as string, args.destDir as string);
      return { tool: 'extract_zip', ...res, durationMs: 0 };
    }
  );

  registry.register(
    def('get_properties', 'Get real file/folder properties (size, dates, attributes, owner).', 'read', 'read', [str('path', 'Path to inspect')]),
    async (args) => {
      const res = await deps.getFileProperties(args.path as string);
      return { tool: 'get_properties', ...res, durationMs: 0 };
    }
  );

  registry.register(
    def('hash_file', 'Compute the SHA-256 hash of a file (streamed, non-blocking).', 'read', 'read', [str('path', 'File to hash')]),
    async (args) => {
      const res = await deps.hashFileSha256(args.path as string);
      return res.ok
        ? { tool: 'hash_file', ok: true, data: { path: args.path, sha256: res.data }, durationMs: 0 }
        : { tool: 'hash_file', ...res, durationMs: 0 };
    }
  );

  registry.register(
    def('open_with', 'Open the Windows Open With dialog for a file.', 'action', 'low', [str('path', 'File to open with another app')]),
    async (args) => {
      const res = await deps.openWithDialog(args.path as string);
      return res.ok
        ? { tool: 'open_with', ok: true, data: { openedWithDialog: args.path }, durationMs: 0 }
        : { tool: 'open_with', ok: false, error: res.error, durationMs: 0 };
    }
  );

  registry.register(
    def('create_shortcut', 'Create a Windows shortcut (.lnk) for a file or folder.', 'action', 'medium', [
      str('targetPath', 'Target file or folder'),
      str('destDir', 'Destination directory for the shortcut'),
      str('name', 'Shortcut name')
    ]),
    async (args) => {
      const res = await deps.createShortcut(args.targetPath as string, args.destDir as string, args.name as string);
      return res.ok
        ? { tool: 'create_shortcut', ok: true, data: { created: res.created }, durationMs: 0 }
        : { tool: 'create_shortcut', ok: false, error: res.error, durationMs: 0 };
    }
  );

  registry.register(
    def('share_send', 'Share or send the selected items to a REAL Windows destination (SendTo shortcut, user folder, drive, registered share target or the native Windows Share Sheet).', 'action', 'low', [
      strList('paths', 'Paths to share'),
      str('destinationQuery', 'Destination the user asked for, eg "WhatsApp", "Desktop" or "windows share sheet"')
    ]),
    async (args) => {
      const paths = (args.paths as string[] | undefined) ?? [];
      const res = await deps.shareSendTo(args.destinationQuery as string, paths);
      if (!res.ok || !res.data) {
        return { tool: 'share_send', ok: false, error: res.error ?? 'Share / Send To failed.', durationMs: 0 };
      }
      return res.data.ok
        ? { tool: 'share_send', ok: true, data: { executed: res.data.executed }, durationMs: 0 }
        : { tool: 'share_send', ok: false, error: res.data.error ?? 'Share / Send To failed.', durationMs: 0 };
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

