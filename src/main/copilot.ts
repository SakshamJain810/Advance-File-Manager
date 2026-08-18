import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { app } from 'electron';
import type {
  CleanupCandidate,
  CleanupResult,
  FileEntry,
  OperationResult,
  RecycleBinItem
} from '../shared/types';
import type {
  DriveInfo,
  DuplicateGroup,
  FolderSize,
  StorageTrend
} from '../shared/agentTypes';
import type { AutomationTask } from '../shared/types';
import { formatBytes } from '../shared/agentTypes';
import type {
  CopilotActionPlan,
  CopilotContext,
  CopilotInsight,
  CopilotInsightKind,
  CopilotRecoverySummary,
  CopilotResponse,
  CopilotSeverity,
  CopilotSnapshot
} from '../shared/copilotTypes';
import * as drivesApi from './drives';
import * as intelligenceApi from './agent/intelligence';
import { analyzeDirectory as analyzeDirApi, findCleanupCandidates as cleanupApi } from './analytics';
import { listRecycleBin as recycleBinListApi } from './recycleBin';
import { storageTrend as storageTrendApi } from './persistence';
import { listAutomations as automationListApi } from './automation';
import { resolveMemoryPath as resolveMemoryPathApi } from './fileMemory';
import { visionRegistry } from './agent/vision';

// ---------------------------------------------------------------------------
// Phase 20 — AFM-X Copilot.
//
// OBSERVE → ANALYZE → IDENTIFY → EXPLAIN → RECOMMEND → ASK → EXECUTE THROUGH
// THE EXISTING AGENT → VERIFY.
//
// Every insight is computed from REAL data (statfs drive usage, budget-capped
// directory walks, hash-based duplicate groups, the real Recycle Bin, recorded
// storage history, the real automation registry). Copilot NEVER fabricates
// numbers and NEVER touches the filesystem directly — approved actions run
// through the existing Agent pipeline (risk → confirmation → execute →
// verify) by submitting an exact, path-bearing request.
// ---------------------------------------------------------------------------

const MAX_AFFECTED_PATHS = 30;
const DAY = 24 * 60 * 60 * 1000;

export interface CopilotDeps {
  getDrives(): Promise<DriveInfo[]>;
  largestFiles(root: string, n?: number): Promise<FileEntry[]>;
  duplicateCandidates(root: string): Promise<DuplicateGroup[]>;
  findCleanupCandidates(root: string): Promise<OperationResult<CleanupResult>>;
  oldFiles(root: string, days?: number): Promise<FileEntry[]>;
  recentFiles(root: string, n?: number): Promise<FileEntry[]>;
  largestFolders(root: string, n?: number): Promise<{ folders: FolderSize[]; truncated: boolean }>;
  folderStats(root: string): Promise<{ fileCount: number; dirCount: number; totalSize: number; truncated: boolean }>;
  listRecycleBin(): Promise<OperationResult<RecycleBinItem[]>>;
  storageTrend(): Promise<OperationResult<StorageTrend>>;
  listAutomations(): Promise<AutomationTask[]>;
  resolveMemoryPath(query: string): Promise<string | null>;
  visionConfigured(): boolean;
  homeDir(): string;
}

/** Real Windows-backed deps (used in production; stubbed in tests). */
export function createDefaultCopilotDeps(): CopilotDeps {
  return {
    getDrives: () => drivesApi.getDrives(),
    largestFiles: (root, n) => intelligenceApi.largestFiles(root, n),
    duplicateCandidates: (root) => intelligenceApi.duplicateCandidates(root),
    findCleanupCandidates: (root) => cleanupApi(root),
    oldFiles: (root, days) => intelligenceApi.oldFiles(root, days),
    recentFiles: (root, n) => intelligenceApi.recentFiles(root, n),
    largestFolders: (root, n) => intelligenceApi.largestFolders(root, n),
    folderStats: async (root) => {
      const r = await analyzeDirApi(root);
      return r.ok && r.data
        ? { fileCount: r.data.totalFiles, dirCount: r.data.totalDirs, totalSize: r.data.totalSize, truncated: r.data.truncated }
        : { fileCount: 0, dirCount: 0, totalSize: 0, truncated: false };
    },
    listRecycleBin: () => recycleBinListApi(),
    storageTrend: () => storageTrendApi(),
    listAutomations: async () => {
      const r = await automationListApi();
      return r.ok && r.data ? r.data : [];
    },
    resolveMemoryPath: async (q) => {
      const r = await resolveMemoryPathApi(q);
      return r.ok ? (r.data ?? null) : null;
    },
    visionConfigured: () => visionRegistry.status().configured,
    homeDir: () => os.homedir()
  };
}

// ---------------------------------------------------------------------------
// Real data gathering
// ---------------------------------------------------------------------------

const INSTALLER_EXTS = new Set(['exe', 'msi', 'msp', 'msu', 'cab']);

export interface InsightData {
  drives: DriveInfo[];
  primaryRoot: string | null;
  largeFiles: FileEntry[];
  duplicateGroups: DuplicateGroup[];
  cleanup: { candidates: CleanupCandidate[]; truncated: boolean };
  oldInstallers: FileEntry[];
  largeFolders: { folders: FolderSize[]; truncated: boolean };
  downloadsDir: string | null;
  downloadsLarge: FileEntry[];
  downloadsOld: FileEntry[];
  downloadsRecent: FileEntry[];
  downloadsFileCount: number;
  recycleBinItems: RecycleBinItem[];
  recycleBinOk: boolean;
  trend: StorageTrend | null;
  automations: AutomationTask[];
}

function downloadsDirOf(home: string): string | null {
  const candidate = path.join(home, 'Downloads');
  return candidate; // existence is checked during the scan
}

/** Most-loaded available drive root (real statfs data) — the primary scope. */
function primaryRootOf(drives: DriveInfo[]): string | null {
  const available = drives.filter((d) => d.available && d.capacity && d.used !== undefined);
  if (available.length === 0) return null;
  available.sort((a, b) => (b.used as number) / (b.capacity as number) - (a.used as number) / (a.capacity as number));
  return available[0].path;
}

/**
 * Gather REAL data for the scan. Budget-capped walks reuse the existing
 * analytics/intelligence engines — no unbounded scanning.
 */
export async function collectInsightData(deps: CopilotDeps, opts: { root?: string } = {}): Promise<InsightData> {
  const drives = await deps.getDrives();
  const home = deps.homeDir();
  const downloads = downloadsDirOf(home);
  let downloadsExists = false;
  if (downloads) {
    try {
      downloadsExists = (await fsp.stat(downloads)).isDirectory();
    } catch {
      downloadsExists = false;
    }
  }
  const primaryRoot = opts.root ?? primaryRootOf(drives);

  const scanRoot = primaryRoot ?? downloads;
  // When the user asks to analyze a SPECIFIC folder (memory resolution), the
  // Downloads insights are noise — only show them when scanning the default
  // scope or Downloads itself.
  const downloadsActive = !opts.root || (downloads !== null && downloads.toLowerCase() === opts.root.toLowerCase());
  const downloadsPath = downloadsActive && downloadsExists ? downloads : null;
  const [largeFiles, duplicateGroups, cleanup, oldFilesList, largeFolders, downloadsLarge, downloadsOld, downloadsRecent, downloadsStats, recycleRes, trendRes, automations] =
    await Promise.all([
      scanRoot ? deps.largestFiles(scanRoot, 15) : Promise.resolve([]),
      scanRoot ? deps.duplicateCandidates(scanRoot) : Promise.resolve([]),
      scanRoot ? deps.findCleanupCandidates(scanRoot) : Promise.resolve({ ok: false, error: 'no scope' }),
      scanRoot ? deps.oldFiles(scanRoot, 180) : Promise.resolve([]),
      scanRoot ? deps.largestFolders(scanRoot, 8) : Promise.resolve({ folders: [], truncated: false }),
      downloadsPath ? deps.largestFiles(downloadsPath, 10) : Promise.resolve([]),
      downloadsPath ? deps.oldFiles(downloadsPath, 90) : Promise.resolve([]),
      downloadsPath ? deps.recentFiles(downloadsPath, 25) : Promise.resolve([]),
      downloadsPath ? deps.folderStats(downloadsPath) : Promise.resolve({ fileCount: 0, dirCount: 0, totalSize: 0, truncated: false }),
      deps.listRecycleBin(),
      deps.storageTrend(),
      deps.listAutomations()
    ]);

  const cleanupData = cleanup.ok && 'data' in cleanup && cleanup.data
    ? cleanup.data
    : { candidates: [] as CleanupCandidate[], truncated: false };

  return {
    drives,
    primaryRoot,
    largeFiles,
    duplicateGroups,
    cleanup: { candidates: cleanupData.candidates ?? [], truncated: Boolean(cleanupData.truncated) },
    oldInstallers: oldFilesList.filter((f) => {
      const dot = f.name.lastIndexOf('.');
      const ext = dot > 0 ? f.name.slice(dot + 1).toLowerCase() : '';
      return INSTALLER_EXTS.has(ext) || /setup|install/i.test(f.name);
    }),
    largeFolders,
    downloadsDir: downloadsExists ? downloads : null,
    downloadsLarge,
    downloadsOld,
    downloadsRecent,
    downloadsFileCount: downloadsStats.fileCount,
    recycleBinItems: recycleRes.ok && recycleRes.data ? recycleRes.data : [],
    recycleBinOk: recycleRes.ok,
    trend: trendRes.ok && trendRes.data ? trendRes.data : null,
    automations
  };
}

// ---------------------------------------------------------------------------
// Insight construction (pure — unit-testable)
// ---------------------------------------------------------------------------

function severityOf(percent: number): CopilotSeverity {
  if (percent >= 95) return 'critical';
  if (percent >= 85) return 'high';
  return 'medium';
}

function dupRecoverable(group: DuplicateGroup): number {
  // Keep ONE copy; the rest are recoverable.
  const keep = Math.max(...group.files.map((f) => f.size));
  return Math.max(0, group.totalSize - keep);
}

export function buildInsightsFromData(data: InsightData): CopilotInsight[] {
  const insights: CopilotInsight[] = [];
  const now = Date.now();

  // 1. Storage pressure — exact statfs numbers, never guessed.
  for (const d of data.drives) {
    if (!d.available || !d.capacity || d.used === undefined || d.free === undefined) continue;
    const percent = Math.round((d.used / d.capacity) * 1000) / 10;
    if (percent < 80) continue;
    insights.push({
      id: `storage_pressure-${d.letter}`,
      kind: 'storage_pressure',
      title: `${d.label} is ${percent}% full`,
      severity: severityOf(percent),
      reason: `${d.label} has only ${(100 - percent).toFixed(1)}% free space.`,
      evidence: `${formatBytes(d.used)} used of ${formatBytes(d.capacity)}, ${formatBytes(d.free)} free`,
      impact: 'A nearly full drive can slow the system and block large downloads or updates.',
      suggestedAction: 'Review the largest files and cleanup candidates on this drive.',
      recoverableBytes: 0,
      affectedPaths: [d.path],
      scope: d.path,
      scopeLabel: d.label,
      confidence: 'high',
      snapshotAt: now
    });
  }

  if (data.primaryRoot) {
    const root = data.primaryRoot;

    // 2. Large files.
    if (data.largeFiles.length > 0) {
      const total = data.largeFiles.reduce((a, f) => a + f.size, 0);
      if (total >= 500 * 1024 * 1024) {
        const paths = data.largeFiles.slice(0, MAX_AFFECTED_PATHS).map((f) => f.path);
      insights.push({
        id: 'large_files',
        kind: 'large_files',
        title: `${data.largeFiles.length} large files use ${formatBytes(total)}`,
        severity: total >= 5 * 1024 ** 3 ? 'high' : 'medium',
        reason: `The largest ${data.largeFiles.length} files in ${root} total ${formatBytes(total)}.`,
        evidence: `${data.largeFiles[0].name} (${formatBytes(data.largeFiles[0].size)}) is the largest`,
        impact: 'Large files are the usual cause of a full drive.',
        suggestedAction: 'Review them and move or archive what is not needed.',
        recoverableBytes: total,
        affectedPaths: paths,
        _recoveryPaths: data.largeFiles.slice(0, 200).map((f) => ({ path: f.path, bytes: f.size })),
        scope: root,
        scopeLabel: root,
        confidence: data.largeFiles.length >= 15 ? 'high' : 'medium',
        snapshotAt: now
      });
      }
    }

    // 3. Duplicates — hash-based, real recoverable size.
    const dupBytes = data.duplicateGroups.reduce((a, g) => a + dupRecoverable(g), 0);
    if (dupBytes >= 100 * 1024 * 1024) {
      const dupPaths: string[] = [];
      for (const g of data.duplicateGroups) {
        const sorted = [...g.files].sort((a, b) => b.size - a.size);
        for (const f of sorted.slice(1)) {
          if (dupPaths.length >= MAX_AFFECTED_PATHS) break;
          dupPaths.push(f.path);
        }
        if (dupPaths.length >= MAX_AFFECTED_PATHS) break;
      }
      const dupRecovery: { path: string; bytes: number }[] = [];
      for (const g of data.duplicateGroups) {
        const sorted = [...g.files].sort((a, b) => b.size - a.size);
        for (const f of sorted.slice(1)) {
          if (dupRecovery.length >= 200) break;
          dupRecovery.push({ path: f.path, bytes: f.size });
        }
        if (dupRecovery.length >= 200) break;
      }
      insights.push({
        id: 'duplicates',
        kind: 'duplicates',
        title: `${formatBytes(dupBytes)} is recoverable from duplicate files`,
        severity: dupBytes >= 5 * 1024 ** 3 ? 'high' : dupBytes >= 1024 ** 3 ? 'medium' : 'low',
        reason: `${data.duplicateGroups.length} duplicate group(s) were found by real content hash in ${root}.`,
        evidence: `Keeping one copy of each group would free ${formatBytes(dupBytes)}`,
        impact: 'Duplicates waste space silently — deleting the extra copies is usually safe and reversible via the Recycle Bin.',
        suggestedAction: 'Move the duplicate copies to the Recycle Bin (reversible).',
        recoverableBytes: dupBytes,
        affectedPaths: dupPaths,
        _recoveryPaths: dupRecovery,
        scope: root,
        scopeLabel: root,
        confidence: 'high',
        snapshotAt: now
      });
    }

    // 4. Old installers.
    if (data.oldInstallers.length > 0) {
      const total = data.oldInstallers.reduce((a, f) => a + f.size, 0);
      if (total >= 200 * 1024 * 1024) {
        insights.push({
          id: 'old_installers',
          kind: 'old_installers',
          title: `${data.oldInstallers.length} old installer file(s) use ${formatBytes(total)}`,
          severity: total >= 2 * 1024 ** 3 ? 'high' : 'medium',
          reason: `Installer files not modified in 180+ days were found in ${root}.`,
          evidence: `${data.oldInstallers.length} file(s), ${formatBytes(total)} total`,
          impact: 'Installers are often useless after installation — and easy to re-download.',
          suggestedAction: 'Move them to the Recycle Bin.',
          recoverableBytes: total,
          affectedPaths: data.oldInstallers.slice(0, MAX_AFFECTED_PATHS).map((f) => f.path),
          _recoveryPaths: data.oldInstallers.slice(0, 200).map((f) => ({ path: f.path, bytes: f.size })),
          scope: root,
          scopeLabel: root,
          confidence: 'medium',
          snapshotAt: now
        });
      }
    }

    // 5. Large folders.
    const bigFolders = data.largeFolders.folders.filter((f) => f.size >= 1024 ** 3).slice(0, 3);
    if (bigFolders.length > 0) {
      insights.push({
        id: 'large_folders',
        kind: 'large_folders',
        title: `${bigFolders[0].name} is the largest folder (${formatBytes(bigFolders[0].size)})`,
        severity: bigFolders[0].size >= 10 * 1024 ** 3 ? 'high' : 'medium',
        reason: `The largest folders in ${root} are ${bigFolders.map((f) => f.name).join(', ')}.`,
        evidence: bigFolders.map((f) => `${f.name}: ${formatBytes(f.size)}`).join(' · '),
        impact: 'A few folders usually dominate drive usage.',
        suggestedAction: 'Open them to see what is inside.',
        recoverableBytes: 0,
        affectedPaths: bigFolders.map((f) => f.path),
        scope: root,
        scopeLabel: root,
        confidence: data.largeFolders.truncated ? 'medium' : 'high',
        snapshotAt: now
      });
    }

    // 6. Cleanup opportunities (category-agnostic candidates).
    if (data.cleanup.candidates.length > 0) {
      const total = data.cleanup.candidates.reduce((a, c) => a + c.size, 0);
      if (total >= 500 * 1024 * 1024) {
        insights.push({
          id: 'cleanup_opportunities',
          kind: 'cleanup_opportunities',
          title: `${data.cleanup.candidates.length} cleanup candidate(s) (${formatBytes(total)})`,
          severity: total >= 5 * 1024 ** 3 ? 'high' : 'medium',
          reason: `Files matching cleanup signals (large, temporary, or untouched for 180+ days) were found in ${root}.`,
          evidence: `${data.cleanup.candidates.length} candidate(s), ${formatBytes(total)} — ${data.cleanup.truncated ? 'scan truncated at budget' : 'full scan'}`,
          impact: 'These are the safest first candidates when the drive is full.',
          suggestedAction: 'Review them and move what is safe to the Recycle Bin.',
          recoverableBytes: total,
          affectedPaths: data.cleanup.candidates.slice(0, MAX_AFFECTED_PATHS).map((c) => c.path),
          _recoveryPaths: data.cleanup.candidates.slice(0, 200).map((c) => ({ path: c.path, bytes: c.size })),
          scope: root,
          scopeLabel: root,
          confidence: data.cleanup.truncated ? 'medium' : 'high',
          snapshotAt: now
        });
      }
    }
  }

  // 7. Downloads clutter — real folder, real files.
  if (data.downloadsDir) {
    const oldTotal = data.downloadsOld.reduce((a, f) => a + f.size, 0);
    if (data.downloadsOld.length >= 5 && oldTotal >= 200 * 1024 * 1024) {        insights.push({
          id: 'downloads_clutter',
          kind: 'downloads_clutter',
          title: `${data.downloadsOld.length} old file(s) in Downloads (${formatBytes(oldTotal)})`,
          severity: oldTotal >= 2 * 1024 ** 3 ? 'high' : 'medium',
          reason: `Files not modified in 90+ days are accumulating in ${data.downloadsDir}.`,
          evidence: `${data.downloadsOld.length} file(s), ${formatBytes(oldTotal)} total`,
          impact: 'Downloads is the most common place for forgotten files.',
          suggestedAction: 'Move the old files to the Recycle Bin or an archive folder.',
          recoverableBytes: oldTotal,
          affectedPaths: data.downloadsOld.slice(0, MAX_AFFECTED_PATHS).map((f) => f.path),
          _recoveryPaths: data.downloadsOld.slice(0, 200).map((f) => ({ path: f.path, bytes: f.size })),
          scope: data.downloadsDir,
          scopeLabel: 'Downloads',
          confidence: 'medium',
          snapshotAt: now
        });
    }

    // 8. Recently changed high-volume folder — real file dates.
    const weekAgo = now - 7 * DAY;
    const recentCount = data.downloadsRecent.filter((f) => f.modified >= weekAgo).length;
    if (recentCount >= 10) {
      insights.push({
        id: 'recently_changed',
        kind: 'recently_changed',
        title: `${recentCount} files changed in Downloads in the last 7 days`,
        severity: 'low',
        reason: `${data.downloadsDir} sees high activity — files are being added regularly.`,
        evidence: `${recentCount} of the most recently modified files date from the last 7 days`,
        impact: 'A high-activity folder is a good candidate for a recurring analysis automation.',
        suggestedAction: 'Consider a weekly analysis automation for Downloads.',
        recoverableBytes: 0,
        affectedPaths: [],
        scope: data.downloadsDir,
        scopeLabel: 'Downloads',
        confidence: 'medium',
        snapshotAt: now
      });
    }

    // 9. Organization opportunity — real loose-file evidence.
    if (data.downloadsFileCount >= 40) {
      insights.push({
        id: 'organization',
        kind: 'organization',
        title: `Downloads has ${data.downloadsFileCount} files and could be organized`,
        severity: 'low',
        reason: `${data.downloadsDir} contains ${data.downloadsFileCount} files.`,
        evidence: `${data.downloadsFileCount} files directly counted in the folder`,
        impact: 'Grouping by type (installers, documents, images) makes files much easier to find.',
        suggestedAction: 'Analyze the folder to propose category folders.',
        recoverableBytes: 0,
        affectedPaths: [data.downloadsDir],
        scope: data.downloadsDir,
        scopeLabel: 'Downloads',
        confidence: 'low',
        snapshotAt: now
      });
    }

    // 10. Automation opportunity — real evidence, no silent creation.
    const downloadsCovered = data.automations.some((a) => a.scopeDir.toLowerCase() === data.downloadsDir?.toLowerCase());
    if (!downloadsCovered && (data.downloadsOld.length >= 5 || data.downloadsFileCount >= 20)) {
      insights.push({
        id: 'automation_opportunity',
        kind: 'automation_opportunity',
        title: 'Downloads accumulates files — automate a weekly analysis',
        severity: 'low',
        reason: `${data.downloadsDir} has ${data.downloadsFileCount} file(s), with ${data.downloadsOld.length} older than 90 days, and no automation covers it.`,
        evidence: `${data.downloadsFileCount} file(s) · ${data.downloadsOld.length} old · 0 automations target it`,
        impact: 'A weekly report-only analysis would surface cleanup candidates automatically.',
        suggestedAction: 'Create a weekly analysis automation (report-only, nothing is deleted).',
        recoverableBytes: 0,
        affectedPaths: [data.downloadsDir],
        scope: data.downloadsDir,
        scopeLabel: 'Downloads',
        confidence: 'high',
        snapshotAt: now
      });
    }
  }

  // 11. Recycle Bin — real OS contents.
  if (data.recycleBinOk && data.recycleBinItems.length > 0) {
    const total = data.recycleBinItems.reduce((a, i) => a + (i.size || 0), 0);
    if (total >= 200 * 1024 * 1024) {
      insights.push({
        id: 'recycle_bin',
        kind: 'recycle_bin',
        title: `The Recycle Bin holds ${data.recycleBinItems.length} item(s) (${formatBytes(total)})`,
        severity: total >= 2 * 1024 ** 3 ? 'medium' : 'low',
        reason: 'Deleted items are still occupying real disk space until the bin is emptied.',
        evidence: `${data.recycleBinItems.length} item(s), ${formatBytes(total)} total`,
        impact: 'Emptying the Recycle Bin is the fastest, safest way to free space (it is permanent).',
        suggestedAction: 'Empty the Recycle Bin (requires confirmation).',
        recoverableBytes: total,
        affectedPaths: [],
        _recoveryPaths: [{ path: 'Recycle Bin', bytes: total }],
        scope: 'Recycle Bin',
        scopeLabel: 'Recycle Bin',
        confidence: 'high',
        snapshotAt: now
      });
    }
  }

  // 12. Storage growth — only with real history.
  if (data.trend) {
    if (data.trend.growthPerDay !== null && data.trend.growthPerDay > 0 && data.trend.daysToLow !== null && data.trend.daysToLow < 60) {
      insights.push({
        id: 'storage_growth',
        kind: 'storage_growth',
        title: `Storage is growing ~${formatBytes(data.trend.growthPerDay)}/day`,
        severity: data.trend.daysToLow < 30 ? 'high' : 'medium',
        reason: `At the current rate the drive reaches 5% free in ~${data.trend.daysToLow} day(s).`,
        evidence: `From ${data.trend.samples} real measurements · ${formatBytes(data.trend.growthPerDay)}/day`,
        impact: 'Projected low-space situation unless usage changes.',
        suggestedAction: 'Review what is growing and consider cleanup or automation.',
        recoverableBytes: 0,
        affectedPaths: [],
        scope: 'All drives',
        scopeLabel: 'Trend',
        confidence: 'high',
        snapshotAt: now
      });
    }
  }

  return rankInsights(insights);
}

/** Rank by severity → recoverable bytes → confidence (no arbitrary values). */
export function rankInsights(insights: CopilotInsight[]): CopilotInsight[] {
  const sev: Record<CopilotSeverity, number> = { critical: 4, high: 3, medium: 2, low: 1 };
  const conf = { high: 3, medium: 2, low: 1 } as const;
  return [...insights].sort((a, b) => {
    if (sev[b.severity] !== sev[a.severity]) return sev[b.severity] - sev[a.severity];
    if (b.recoverableBytes !== a.recoverableBytes) return b.recoverableBytes - a.recoverableBytes;
    return conf[b.confidence] - conf[a.confidence];
  });
}

/**
 * Overlap-safe recovery: each path counted once across ALL categories.
 * Uses the REAL per-path bytes each insight recorded (_recoveryPaths): the
 * same file listed by two categories maps to ONE entry whose bytes are the
 * file's real size, so double counting is removed correctly.
 */
export function recoverySummary(insights: CopilotInsight[]): CopilotRecoverySummary {
  const perPath = new Map<string, { bytes: number; categories: Set<CopilotInsightKind> }>();
  let gross = 0;
  for (const insight of insights) {
    if (insight.recoverableBytes <= 0) continue;
    gross += insight.recoverableBytes;
    const rec = insight._recoveryPaths ?? [];
    for (const { path, bytes } of rec) {
      const cur = perPath.get(path);
      if (cur) {
        // The same real file — bytes are the file's real size from any
        // category, so take the maximum and record the overlap.
        cur.bytes = Math.max(cur.bytes, bytes);
        cur.categories.add(insight.kind);
      } else {
        perPath.set(path, { bytes, categories: new Set([insight.kind]) });
      }
    }
  }
  const uniqueBytes = [...perPath.values()].reduce((a, v) => a + v.bytes, 0);
  const overlapBytes = Math.max(0, gross - uniqueBytes);
  const overlappingCategories = [...perPath.values()].filter((v) => v.categories.size > 1).length;
  return {
    uniqueBytes,
    grossBytes: gross,
    overlapBytes,
    explanation:
      overlapBytes > 0
        ? `${formatBytes(gross)} across categories; ${formatBytes(overlapBytes)} (${overlappingCategories} path(s)) counted in more than one category, so the unique recovery is ${formatBytes(uniqueBytes)}.`
        : `${formatBytes(uniqueBytes)} across ${perPath.size} real path(s), each counted once.`
  };
}

// ---------------------------------------------------------------------------
// Action plans — executed ONLY through the existing Agent
// ---------------------------------------------------------------------------

function capPaths(paths: string[]): string[] {
  return paths.slice(0, MAX_AFFECTED_PATHS);
}

function joinPaths(paths: string[]): string {
  return capPaths(paths).map((p) => `"${p}"`).join(', ');
}

export async function buildActionPlan(insight: CopilotInsight): Promise<CopilotActionPlan> {
  const base = {
    insightId: insight.id,
    kind: insight.kind,
    title: insight.title,
    found: `${insight.evidence}.`,
    why: insight.reason,
    affectedPaths: capPaths(insight.affectedPaths),
    affectedSizeBytes: insight.recoverableBytes,
    plannedChanges: [] as string[],
    risk: 'medium' as CopilotActionPlan['risk']
  };
  const list = capPaths(insight.affectedPaths);
  const quoted = joinPaths(list);
  const more = list.length < insight.affectedPaths.length ? ` (${insight.affectedPaths.length - list.length} more)` : '';

  switch (insight.kind) {
    case 'storage_pressure': {
      const root = insight.scope;
      return {
        ...base,
        plannedChanges: [
          `Run a cleanup analysis on ${root} (read-only).`,
          'Review the proposed candidates, then move approved ones to the Recycle Bin.'
        ],
        risk: 'medium',
        agentRequestText: `Find what can safely be cleaned on ${root}`
      };
    }
    case 'large_files':
    case 'duplicates':
    case 'old_installers':
    case 'downloads_clutter':
    case 'cleanup_opportunities': {
      if (list.length === 0) {
        return {
          ...base,
          plannedChanges: ['Analyze the folder to find actionable files.'],
          risk: 'low',
          agentRequestText: `Analyze ${insight.scope}`
        };
      }
      const verb = insight.kind === 'large_files' ? 'Move' : 'Move';
      return {
        ...base,
        plannedChanges: [
          `${verb} ${list.length} file(s)${more} to the Recycle Bin (reversible).`,
          'The Agent verifies every move after execution.'
        ],
        risk: insight.kind === 'cleanup_opportunities' || insight.kind === 'large_files' ? 'high' : 'medium',
        agentRequestText: `${verb} the following files to the Recycle Bin: ${quoted}${more}`
      };
    }
    case 'recycle_bin':
      return {
        ...base,
        plannedChanges: ['Permanently empty the Recycle Bin (irreversible).'],
        risk: 'high',
        agentRequestText: 'Empty the Recycle Bin'
      };
    case 'large_folders':
      return {
        ...base,
        plannedChanges: ['Open the largest folder to see what is inside.'],
        risk: 'low',
        agentRequestText: `Show me what is using space in ${list[0] ?? insight.scope}`
      };
    case 'storage_growth':
      return {
        ...base,
        plannedChanges: ['Record another storage sample and show the trend.'],
        risk: 'low',
        agentRequestText: 'Analyze my storage trend'
      };
    case 'recently_changed':
    case 'organization':
      return {
        ...base,
        plannedChanges: ['Analyze the folder and propose organization actions.'],
        risk: 'low',
        agentRequestText: `Analyze ${insight.scope}`
      };
    case 'automation_opportunity': {
      const scope = insight.scope;
      const scopeLabel = insight.scopeLabel;
      return {
        ...base,
        plannedChanges: ['Create a weekly, report-only analysis automation (nothing is deleted).'],
        risk: 'low',
        agentRequestText: '',
        automationDraft: {
          name: `Weekly ${scopeLabel} analysis`,
          description: `Report-only analysis of ${scope} every Sunday. Created from a Copilot suggestion.`,
          triggerLabel: 'Weekly · Sunday',
          actionLabel: 'Cleanup report',
          scopeDir: scope
        }
      };
    }
  }
}

// ---------------------------------------------------------------------------
// Session state + NL resolution
// ---------------------------------------------------------------------------

interface CopilotSession {
  state: CopilotSnapshot['state'];
  insights: CopilotInsight[];
  insufficient: string[];
  scannedScopes: string[];
  lastRefreshAt: number | null;
  running: boolean;
  message: string | null;
  activeInsightId: string | null;
  plan: CopilotActionPlan | null;
  suppressedKinds: CopilotInsightKind[];
}

const session: CopilotSession = {
  state: 'idle',
  insights: [],
  insufficient: [],
  scannedScopes: [],
  lastRefreshAt: null,
  running: false,
  message: null,
  activeInsightId: null,
  plan: null,
  suppressedKinds: []
};

function prefsPath(): string {
  return path.join(app.getPath('userData'), 'copilot-preferences.json');
}

async function saveSuppressedKinds(kinds: CopilotInsightKind[]): Promise<void> {
  try {
    await fsp.mkdir(path.dirname(prefsPath()), { recursive: true });
    await fsp.writeFile(prefsPath(), JSON.stringify({ suppressedKinds: kinds }, null, 2), 'utf8');
  } catch {
    // best-effort persistence
  }
}

/** Test-only: reset the module session (dismissals/suppression are session state). */
export function resetCopilotSessionForTests(): void {
  session.state = 'idle';
  session.insights = [];
  session.insufficient = [];
  session.scannedScopes = [];
  session.lastRefreshAt = null;
  session.running = false;
  session.message = null;
  session.activeInsightId = null;
  session.plan = null;
  session.suppressedKinds = [];
}

function snapshotOf(s: CopilotSession): CopilotSnapshot {
  const suppressed = new Set(s.suppressedKinds);
  const visible = s.insights.filter((i) => !suppressed.has(i.kind));
  return {
    state: s.state,
    insights: visible,
    insufficient: s.insufficient,
    scannedScopes: s.scannedScopes,
    lastRefreshAt: s.lastRefreshAt,
    running: s.running,
    message: s.message,
    recovery: recoverySummary(visible),
    visionConfigured: visionRegistry.status().configured,
    suppressedKinds: [...s.suppressedKinds],
    activeInsightId: s.activeInsightId,
    plan: s.plan
  };
}

function activeInsight(s: CopilotSession): CopilotInsight | null {
  return s.insights.find((i) => i.id === s.activeInsightId) ?? null;
}

/** Full refresh: OBSERVE → ANALYZE → IDENTIFY (real data only). */
export async function refreshCopilot(deps: CopilotDeps = createDefaultCopilotDeps(), opts: { root?: string } = {}): Promise<CopilotSnapshot> {
  session.running = true;
  session.message = null;
  const suppressed = new Set(session.suppressedKinds);
  try {
    const data = await collectInsightData(deps, opts);
    const insufficient: string[] = [];
    if (!data.primaryRoot && !data.downloadsDir) {
      insufficient.push('No accessible drive — unable to determine storage usage.');
    }
    if (!data.trend || data.trend.growthPerDay === null) {
      insufficient.push('Storage trend: not enough history yet — record a sample to enable prediction.');
    }
    if (data.recycleBinOk && data.recycleBinItems.length === 0) {
      insufficient.push('Recycle Bin: empty — nothing to recover.');
    } else if (!data.recycleBinOk) {
      insufficient.push('Recycle Bin: could not be read on this system.');
    }
    const insights = buildInsightsFromData(data);
    session.insights = insights.filter((i) => !suppressed.has(i.kind));
    session.insufficient = insufficient;
    session.scannedScopes = [...new Set([...(data.primaryRoot ? [data.primaryRoot] : []), ...insights.map((i) => i.scopeLabel), data.downloadsDir ? 'Downloads' : ''].filter(Boolean))];
    session.lastRefreshAt = Date.now();
    session.state = session.insights.length > 0 ? 'ready' : 'ready';
    session.activeInsightId = session.insights[0]?.id ?? null;
    session.plan = null;
    session.message = null;
  } catch (err) {
    session.state = 'failed';
    session.message = err instanceof Error ? err.message : 'Copilot analysis failed.';
  } finally {
    session.running = false;
  }
  return snapshotOf(session);
}

export function getCopilotSnapshot(): CopilotSnapshot {
  return snapshotOf(session);
}

/** Build the review plan for an insight (READ-ONLY — no execution). */
export async function reviewInsight(insightId: string): Promise<CopilotActionPlan | null> {
  const insight = session.insights.find((i) => i.id === insightId) ?? (session.activeInsightId === insightId ? activeInsight(session) : null);
  if (!insight) return null;
  session.activeInsightId = insight.id;
  session.plan = await buildActionPlan(insight);
  session.state = 'action_available';
  return session.plan;
}

/** Dismiss ONE insight (session-scoped — the category stays visible). */
export function dismissInsight(insightId: string): CopilotSnapshot {
  session.insights = session.insights.filter((i) => i.id !== insightId);
  if (session.activeInsightId === insightId) {
    session.activeInsightId = session.insights[0]?.id ?? null;
    session.plan = null;
    session.state = session.insights.length > 0 ? 'ready' : 'dismissed';
  }
  return snapshotOf(session);
}

/** Persistent per-kind suppression — ONLY on explicit user request. */
export async function ignoreKind(kind: CopilotInsightKind): Promise<CopilotSnapshot> {
  if (!session.suppressedKinds.includes(kind)) {
    session.suppressedKinds.push(kind);
    await saveSuppressedKinds(session.suppressedKinds);
  }
  session.insights = session.insights.filter((i) => i.kind !== kind);
  if (session.activeInsightId && !session.insights.some((i) => i.id === session.activeInsightId)) {
    session.activeInsightId = session.insights[0]?.id ?? null;
    session.plan = null;
  }
  return snapshotOf(session);
}

/** Un-suppress a kind (Settings/undo path). */
export async function restoreKind(kind: CopilotInsightKind): Promise<CopilotSnapshot> {
  session.suppressedKinds = session.suppressedKinds.filter((k) => k !== kind);
  await saveSuppressedKinds(session.suppressedKinds);
  return refreshCopilot();
}

/** Load suppressed kinds at startup (persistent, user-requested suppression). */
export async function loadCopilotPreferences(): Promise<void> {
  try {
    const raw = await fsp.readFile(prefsPath(), 'utf8');
    const data = JSON.parse(raw) as { suppressedKinds?: CopilotInsightKind[] };
    if (Array.isArray(data.suppressedKinds)) {
      session.suppressedKinds = data.suppressedKinds.filter((k): k is CopilotInsightKind =>
        k === 'storage_pressure' || k === 'large_files' || k === 'duplicates' ||
        k === 'old_installers' || k === 'downloads_clutter' || k === 'large_folders' ||
        k === 'storage_growth' || k === 'recycle_bin' || k === 'cleanup_opportunities' ||
        k === 'automation_opportunity' || k === 'recently_changed' || k === 'organization'
      );
    }
  } catch {
    // no prefs yet — fine
  }
}

// ---------------------------------------------------------------------------
// Natural-language commands ("Fix this", "Do it", "Show me the files", …)
// ---------------------------------------------------------------------------

export interface RespondResult extends CopilotResponse {
  snapshot: CopilotSnapshot;
}

/**
 * Resolve a contextual Copilot command against the ACTIVE insight. "this"
 * always refers to the active insight; when none exists the response asks for
 * clarification instead of guessing. Explicit current requests (analyze X,
 * refresh) always win over remembered context.
 */
export async function copilotRespond(
  raw: string,
  context: CopilotContext,
  deps: CopilotDeps = createDefaultCopilotDeps()
): Promise<RespondResult> {
  const text = raw.trim();
  const lower = text.toLowerCase();

  // Explicit refresh / analyze requests — memory may resolve "my <folder>".
  // "Analyze this" resolves against the ACTIVE insight's real scope.
  if (/\b(?:refresh|rescan)\b/.test(lower) || /\b(?:analyze|scan|look at)\b/.test(lower)) {
    let root: string | undefined;
    if (/\banalyze\s+this\b/.test(lower)) {
      const insight = activeInsight(session);
      if (insight && /^[a-z]:[\\/]/i.test(insight.scope)) root = insight.scope;
    } else {
      const memMatch = lower.match(/\b(?:analyze|scan|look at)\s+my\s+([a-z0-9 _-]{1,40})/i);
      if (memMatch) {
        const memPath = await deps.resolveMemoryPath(memMatch[1]);
        if (memPath) root = memPath;
      }
    }
    const snap = await refreshCopilot(deps, { root });
    return { snapshot: snap, action: 'none', message: snap.message };
  }

  const insight = activeInsight(session);

  // "Fix my storage" → full refresh, then build the plan for the top-ranked
  // real insight (review first — execution always routes through the Agent).
  if (/\bfix\b[\s\S]*\bstorage\b/.test(lower)) {
    await refreshCopilot(deps);
    const top = session.insights[0];
    if (!top) {
      return { snapshot: snapshotOf(session), action: 'clarify', message: 'No actionable storage insight right now — nothing to fix.' };
    }
    const p = await buildActionPlan(top);
    session.activeInsightId = top.id;
    session.plan = p;
    session.state = 'action_available';
    return { snapshot: snapshotOf(session), action: 'approve', plan: p, message: p.agentRequestText || 'Automation draft ready for review.' };
  }

  // "Don't show me this again" → persistent per-kind suppression (explicit).
  if (/\bdon'?t\s+show\s+(?:me\s+)?this\s+again\b/.test(lower)) {
    if (!insight) return { snapshot: snapshotOf(session), action: 'clarify', message: 'No active insight to suppress.' };
    const snap = await ignoreKind(insight.kind);
    return { snapshot: snap, action: 'none', message: `"${insight.kind}" insights are now suppressed.` };
  }

  // "Ignore this" / "dismiss" → session-scoped dismissal.
  if (/\b(?:ignore|dismiss|hide)\s+this\b/.test(lower) || /^ignore$/i.test(lower)) {
    if (!insight) return { snapshot: snapshotOf(session), action: 'clarify', message: 'No active insight to ignore.' };
    const snap = dismissInsight(insight.id);
    return { snapshot: snap, action: 'none', message: 'Insight dismissed.' };
  }

  // "Why is this happening?" / "explain" → real evidence.
  if (/\bwhy\b|\bexplain\b/.test(lower)) {
    if (!insight) return { snapshot: snapshotOf(session), action: 'clarify', message: 'No active insight to explain.' };
    return {
      snapshot: snapshotOf(session),
      action: 'explain',
      message: `${insight.reason} ${insight.evidence}. ${insight.impact}`
    };
  }

  // "Show me the files" → reveal the real affected paths.
  if (/\bshow\s+me\s+(?:the\s+)?files?\b|\bopen\s+the\s+files?\b|\bwhich\s+files\b/.test(lower)) {
    if (!insight) return { snapshot: snapshotOf(session), action: 'clarify', message: 'No active insight to show files for.' };
    const first = insight.affectedPaths[0];
    return {
      snapshot: snapshotOf(session),
      action: first ? 'show_files' : 'none',
      navigatePath: first,
      plan: session.plan ?? undefined,
      message: insight.affectedPaths.length > 0
        ? `Showing ${insight.affectedPaths.length} affected file(s).`
        : 'This insight has no individual files — it is a folder-level observation.'
    };
  }

  // "Fix this" / "Do it" / "Clean this up" / "Take action" → build the plan
  // and route it to the EXISTING Agent (its confirmation gate still applies).
  if (/\b(?:fix|do it|do this|clean\s+(?:this|it|up)|take action|go ahead)\b/.test(lower) || /^do\s+it$/i.test(lower)) {
    if (!insight) return { snapshot: snapshotOf(session), action: 'clarify', message: 'No active insight to act on. Pick an insight first.' };
    if (session.plan && session.plan.insightId === insight.id) {
      return { snapshot: snapshotOf(session), action: 'approve', plan: session.plan, message: session.plan.agentRequestText || 'Automation draft ready for review.' };
    }
    const plan = await buildActionPlan(insight);
    session.activeInsightId = insight.id;
    session.plan = plan;
    session.state = 'action_available';
    return { snapshot: snapshotOf(session), action: 'approve', plan, message: plan.agentRequestText || 'Automation draft ready for review.' };
  }

  // "Review" → show the plan detail.
  if (/\breview\b/.test(lower)) {
    if (!insight) return { snapshot: snapshotOf(session), action: 'clarify', message: 'No active insight to review.' };
    const plan = session.plan && session.plan.insightId === insight.id ? session.plan : await buildActionPlan(insight);
    session.plan = plan;
    session.state = 'action_available';
    return { snapshot: snapshotOf(session), action: 'none', plan, message: null };
  }

  return { snapshot: snapshotOf(session), action: 'clarify', message: `I didn't understand "${text}". Try "Fix this", "Show me the files", "Why is this happening?", "Ignore this", or "Refresh".` };
}
