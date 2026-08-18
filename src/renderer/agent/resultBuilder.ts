import {
  formatBytes,
  type AgentPlanStep,
  type AgentRequest,
  type AgentResponse,
  type AgentResultCollection,
  type AgentResultType,
  type DriveInfo,
  type DuplicateGroup,
  type ToolResult
} from '../../shared/agentTypes';
import type { CleanupCandidate, FileEntry } from '../../shared/types';

// ---------------------------------------------------------------------------
// Agent Search Results builder (pure, unit-testable).
//
// Turns a completed AgentResponse (which carries the real ToolResults from the
// orchestrator) into a typed, session-oriented AgentResultCollection. The
// collection only holds *references* to real filesystem paths — it never
// copies, moves or duplicates anything. Every count / size / path shown comes
// from the actual tool result data; nothing is invented.
// ---------------------------------------------------------------------------

/** Result-producing tools and how their `data` carries the items. */
const SEARCH_TOOL_KINDS: { tool: string; type: AgentResultType; pick: (data: unknown) => FileEntry[] | null }[] = [
  { tool: 'search_files', type: 'files', pick: pickMatches },
  { tool: 'search_by_extension', type: 'files', pick: pickMatches },
  { tool: 'search_by_size', type: 'files', pick: pickMatches },
  { tool: 'search_by_date', type: 'files', pick: pickMatches },
  { tool: 'search_pc', type: 'files', pick: pickMatches },
  { tool: 'search_content', type: 'files', pick: pickMatches },
  { tool: 'find_large_files', type: 'files', pick: pickFiles },
  { tool: 'find_old_files', type: 'files', pick: pickFiles },
  { tool: 'get_recent_files', type: 'files', pick: pickFiles },
  { tool: 'find_empty_folders', type: 'folders', pick: pickFolders },
  { tool: 'find_empty_folders_pc', type: 'folders', pick: pickFolders },
  { tool: 'find_largest_folders', type: 'folders', pick: pickFolders },
  { tool: 'find_largest_folders_pc', type: 'folders', pick: pickFolders },
  { tool: 'find_duplicates', type: 'duplicates', pick: () => null },
  { tool: 'find_duplicates_pc', type: 'duplicates', pick: () => null },
  { tool: 'find_cleanup_candidates', type: 'mixed', pick: pickCandidates },
  { tool: 'find_cleanup_candidates_pc', type: 'mixed', pick: pickCandidates }
];

/** Tools that aggregate across all accessible drives (report searched/skipped). */
const WHOLE_PC_TOOLS: ReadonlySet<string> = new Set([
  'search_pc',
  'find_duplicates_pc',
  'find_empty_folders_pc',
  'find_largest_folders_pc',
  'find_cleanup_candidates_pc',
  'list_drives'
]);

function pickMatches(data: unknown): FileEntry[] | null {
  const d = data as { matches?: unknown } | null;
  return Array.isArray(d?.matches) ? (d.matches as FileEntry[]).filter(isFileEntry) : null;
}

function pickFiles(data: unknown): FileEntry[] | null {
  const d = data as { files?: unknown } | null;
  return Array.isArray(d?.files) ? (d.files as FileEntry[]).filter(isFileEntry) : null;
}

function pickFolders(data: unknown): FileEntry[] | null {
  const d = data as { folders?: unknown } | null;
  if (!Array.isArray(d?.folders)) return null;
  // FolderSize entries ({name,path,size,fileCount}) and FileEntry both carry
  // name/path/size — normalize to FileEntry with kind 'directory'.
  return (d.folders as unknown[]).map((f) => {
    const o = f as { name?: unknown; path?: unknown; size?: unknown; modified?: unknown; kind?: unknown };
    return {
      name: String(o.name ?? ''),
      path: String(o.path ?? ''),
      kind: 'directory' as const,
      size: Number(o.size ?? 0),
      modified: Number(o.modified ?? 0)
    };
  });
}

function pickCandidates(data: unknown): FileEntry[] | null {
  const d = data as { candidates?: unknown } | null;
  if (!Array.isArray(d?.candidates)) return null;
  return (d.candidates as CleanupCandidate[]).map((c) => ({
    name: c.name,
    path: c.path,
    kind: c.category === 'empty-dir' ? ('directory' as const) : ('file' as const),
    size: c.size,
    modified: c.modified
  }));
}

function isFileEntry(v: unknown): v is FileEntry {
  return (
    typeof v === 'object' &&
    v !== null &&
    typeof (v as FileEntry).path === 'string' &&
    typeof (v as FileEntry).name === 'string' &&
    ((v as FileEntry).kind === 'file' || (v as FileEntry).kind === 'directory')
  );
}

function pickDuplicateGroups(data: unknown): DuplicateGroup[] | null {
  const d = data as { groups?: unknown } | null;
  if (!Array.isArray(d?.groups)) return null;
  return d.groups.filter((g): g is DuplicateGroup => typeof g === 'object' && g !== null && Array.isArray((g as DuplicateGroup).files));
}

function sumSizes(entries: FileEntry[]): number {
  return entries.reduce((a, e) => a + (e.size || 0), 0);
}

/** Human-friendly scope label from a root directory. */
function scopeLabel(rootDir: string): string {
  if (!rootDir) return 'Configured scope';
  return rootDir;
}

/** True when a plan step produced a usable search/analysis result. */
export function stepProducedResults(step: AgentPlanStep): boolean {
  return Boolean(step.result?.ok && step.result?.data);
}

/**
 * Build a result collection from a completed agent response. Returns null when
 * the response contains no usable file/analysis results (eg pure clarification,
 * a declined destructive plan, or a busy/failed request).
 */
export function buildResultCollection(response: AgentResponse, request: AgentRequest): AgentResultCollection | null {
  if (!response.plan) return null;
  const producing = response.plan.steps.filter(stepProducedResults);
  if (producing.length === 0) return null;

  const collection: AgentResultCollection = {
    id: `results-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    title: titleForPlan(response.plan.steps),
    query: request.text,
    scope: scopeLabel(scopeForSteps(producing, request)),
    resultType: 'files',
    entries: [],
    count: 0,
    totalSize: 0,
    durationMs: producing.reduce((a, s) => a + (s.result?.durationMs ?? 0), 0),
    createdAt: Date.now()
  };

  for (const step of producing) {
    const result = step.result as ToolResult;
    const data = result.data;
    const kind = SEARCH_TOOL_KINDS.find((k) => k.tool === step.tool);

    // Whole-PC scans carry which drives were searched / skipped.
    if (WHOLE_PC_TOOLS.has(step.tool)) {
      const drivesSearched =
        (data as { drivesSearched?: string[] } | null)?.drivesSearched ??
        (data as { drives?: DriveInfo[] } | null)?.drives?.filter((d) => d.available).map((d) => d.label) ??
        [];
      const skippedDrives = (data as { skippedDrives?: string[] } | null)?.skippedDrives ?? [];
      collection.scopeType = 'this_pc';
      collection.searchedDrives = drivesSearched;
      collection.skippedDrives = skippedDrives;
      // The header renders "Scope: THIS PC" plus the real searched/skipped
      // drive lists separately — never a misleading single-path fallback.
      collection.scope = 'This PC';
    }

    // Honest completion state from the real tool result: a search that was
    // cancelled, truncated or skipped inaccessible locations is NEVER reported
    // as a complete scan. Only present when the tool actually reports it.
    const d = data as { complete?: unknown; cancelled?: unknown; truncated?: unknown; inaccessibleCount?: unknown; totalFound?: unknown } | null;
    if (d && typeof d.complete === 'boolean') collection.searchComplete = d.complete;
    if (d && typeof d.cancelled === 'boolean') collection.searchCancelled = d.cancelled;
    if (d && typeof d.truncated === 'boolean') collection.searchTruncated = d.truncated;
    if (d && typeof d.inaccessibleCount === 'number') collection.inaccessibleCount = d.inaccessibleCount;
    if (d && typeof d.totalFound === 'number') collection.totalMatches = d.totalFound;

    if (step.tool === 'find_duplicates' || step.tool === 'find_duplicates_pc') {
      const groups = pickDuplicateGroups(data);
      if (groups && groups.length > 0) {
        collection.resultType = 'duplicates';
        collection.duplicateGroups = groups;
        const all = groups.flatMap((g) => g.files);
        collection.entries = all;
        collection.count = all.length;
        collection.totalSize = groups.reduce((a, g) => a + (g.totalSize ?? 0), 0);
      }
      continue;
    }

    if (step.tool === 'get_folder_stats' || step.tool === 'get_disk_usage' || step.tool === 'list_drives') {
      const rows = analyticalRows(step.tool, data);
      if (rows) {
        collection.resultType = 'analytical';
        collection.analytical = rows;
        collection.count = rows.length;
      }
      continue;
    }

    if (!kind) continue;
    const entries = kind.pick(data);
    if (!entries) continue;

    // Prefer the most specific result type; empty-folders/largest-folders are folders.
    if (collection.resultType === 'files' && kind.type === 'folders') collection.resultType = 'folders';
    if (kind.type === 'mixed') collection.resultType = 'mixed';
    if (kind.type === 'files' && entries.some((e) => e.kind === 'directory')) collection.resultType = 'mixed';

    collection.entries.push(...entries);
    collection.count += entries.length;
    collection.totalSize += sumSizes(entries);
  }

  // No actual items but a step ran (eg zero matches) — still presentable.
  if (collection.entries.length === 0 && collection.analytical === undefined && collection.duplicateGroups === undefined) {
    return collection;
  }
  return collection;
}

function scopeForSteps(steps: AgentPlanStep[], request: AgentRequest): string {
  for (const s of steps) {
    const rootDir = (s.args.rootDir as string | undefined) ?? (s.args.path as string | undefined);
    if (rootDir) return rootDir;
  }
  return request.context?.currentDir ?? '';
}

function titleForPlan(steps: AgentPlanStep[]): string {
  const producing = steps.filter(stepProducedResults);
  const label = producing.map((s) => s.label).filter(Boolean).join(' · ');
  return label || 'Agent search results';
}

function analyticalRows(tool: string, data: unknown): { label: string; value: string }[] | null {
  if (tool === 'get_folder_stats') {
    const d = data as {
      path?: string;
      totalSize?: number;
      fileCount?: number;
      dirCount?: number;
      truncated?: boolean;
    } | null;
    if (!d || typeof d.totalSize !== 'number') return null;
    return [
      { label: 'Folder', value: d.path ?? '' },
      { label: 'Total size', value: formatBytes(d.totalSize ?? 0) },
      { label: 'Files', value: String(d.fileCount ?? 0) },
      { label: 'Folders', value: String(d.dirCount ?? 0) },
      { label: 'Scan', value: d.truncated ? 'Truncated (budget reached)' : 'Complete' }
    ];
  }
  if (tool === 'get_disk_usage') {
    const d = data as {
      path?: string;
      capacity?: number;
      used?: number;
      free?: number;
      percentUsed?: number;
    } | null;
    if (!d || typeof d.capacity !== 'number') return null;
    return [
      { label: 'Path', value: d.path ?? '' },
      { label: 'Capacity', value: formatBytes(d.capacity) },
      { label: 'Used', value: formatBytes(d.used ?? 0) },
      { label: 'Free', value: formatBytes(d.free ?? 0) },
      { label: 'Used %', value: `${d.percentUsed ?? 0}%` }
    ];
  }
  if (tool === 'list_drives') {
    const d = data as { drives?: DriveInfo[] } | null;
    if (!Array.isArray(d?.drives)) return null;
    const available = d.drives.filter((x) => x.available);
    const capacity = available.reduce((a, x) => a + (x.capacity ?? 0), 0);
    const used = available.reduce((a, x) => a + (x.used ?? 0), 0);
    const free = available.reduce((a, x) => a + (x.free ?? 0), 0);
    const rows: { label: string; value: string }[] = [
      { label: 'Drives', value: `${available.length} accessible` },
      { label: 'Total capacity', value: formatBytes(capacity) },
      { label: 'Used', value: formatBytes(used) },
      { label: 'Free', value: formatBytes(free) }
    ];
    if (capacity > 0) {
      rows.push({ label: 'Used %', value: `${Math.round((used / capacity) * 100)}%` });
    }
    return rows;
  }
  return null;
}
