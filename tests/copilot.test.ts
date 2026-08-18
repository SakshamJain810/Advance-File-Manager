import { describe, it, expect, vi, beforeEach } from 'vitest';
import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

// Mock electron (app.getPath for storage history + copilot prefs) before any
// main-process import that touches it.
const tmpUserData = path.join(os.tmpdir(), `afm-copilot-test-${process.pid}`);
vi.mock('electron', () => ({
  app: { getPath: () => tmpUserData }
}));

import {
  buildInsightsFromData,
  collectInsightData,
  recoverySummary,
  rankInsights,
  refreshCopilot,
  dismissInsight,
  ignoreKind,
  copilotRespond,
  buildActionPlan,
  getCopilotSnapshot,
  resetCopilotSessionForTests,
  type CopilotDeps,
  type InsightData
} from '../src/main/copilot';
import type { DriveInfo } from '../src/shared/agentTypes';
import type { CopilotInsight } from '../src/shared/copilotTypes';

const MB = 1024 ** 2;
const GB = 1024 ** 3;

function drive(letter: string, used: number, capacity: number): DriveInfo {
  return { letter, path: `${letter}:\\`, label: `${letter}:`, available: true, capacity, used, free: capacity - used, kind: 'unknown' as const };
}

function insight(partial: Partial<CopilotInsight>): CopilotInsight {
  return {
    id: 'i1',
    kind: 'large_files',
    title: 'T',
    severity: 'medium',
    reason: 'r',
    evidence: 'e',
    impact: 'i',
    suggestedAction: 'a',
    recoverableBytes: 0,
    affectedPaths: [],
    scope: 'C:\\',
    scopeLabel: 'C:',
    confidence: 'high',
    snapshotAt: Date.now(),
    ...partial
  };
}

beforeEach(async () => {
  await fsp.rm(tmpUserData, { recursive: true, force: true });
  await fsp.mkdir(tmpUserData, { recursive: true });
  resetCopilotSessionForTests();
});

describe('Phase 20 — storage pressure insight (real statfs-style data)', () => {
  it('surfaces a critical insight when a drive is 96% full (less than 5% free)', () => {
    const data: InsightData = {
      drives: [drive('C', 96 * GB, 100 * GB), drive('D', 50 * GB, 100 * GB)],
      primaryRoot: 'C:\\',
      largeFiles: [], duplicateGroups: [], cleanup: { candidates: [], truncated: false },
      oldInstallers: [], largeFolders: { folders: [], truncated: false },
      downloadsDir: null, downloadsLarge: [], downloadsOld: [], downloadsRecent: [], downloadsFileCount: 0,
      recycleBinItems: [], recycleBinOk: true, trend: null, automations: []
    };
    const insights = buildInsightsFromData(data);
    const pressure = insights.find((i) => i.kind === 'storage_pressure');
    expect(pressure).toBeDefined();
    expect(pressure!.severity).toBe('critical');
    expect(pressure!.evidence).toContain('96.0 GB used of 100 GB');
    // Only the 96%-full drive is surfaced, never invented.
    expect(insights.filter((i) => i.kind === 'storage_pressure')).toHaveLength(1);
  });

  it('does NOT surface storage pressure when drives are healthy', () => {
    const data: InsightData = {
      drives: [drive('C', 40 * GB, 100 * GB)],
      primaryRoot: 'C:\\',
      largeFiles: [], duplicateGroups: [], cleanup: { candidates: [], truncated: false },
      oldInstallers: [], largeFolders: { folders: [], truncated: false },
      downloadsDir: null, downloadsLarge: [], downloadsOld: [], downloadsRecent: [], downloadsFileCount: 0,
      recycleBinItems: [], recycleBinOk: true, trend: null, automations: []
    };
    expect(buildInsightsFromData(data).some((i) => i.kind === 'storage_pressure')).toBe(false);
  });
});

describe('Phase 20 — large-file, duplicate and cleanup insights use real numbers', () => {
  const base = (over: Partial<InsightData>): InsightData => ({
    drives: [drive('C', 94 * GB, 100 * GB)],
    primaryRoot: 'C:\\',
    largeFiles: [], duplicateGroups: [], cleanup: { candidates: [], truncated: false },
    oldInstallers: [], largeFolders: { folders: [], truncated: false },
    downloadsDir: null, downloadsLarge: [], downloadsOld: [], downloadsRecent: [], downloadsFileCount: 0,
    recycleBinItems: [], recycleBinOk: true, trend: null, automations: [],
    ...over
  });

  it('large-file insight reports the real aggregate size', () => {
    const large = [
      { name: 'a.iso', path: 'C:\\a.iso', kind: 'file' as const, size: 10 * GB, modified: 0 },
      { name: 'b.iso', path: 'C:\\b.iso', kind: 'file' as const, size: 8 * GB, modified: 0 }
    ];
    const insights = buildInsightsFromData(base({ largeFiles: large }));
    const li = insights.find((i) => i.kind === 'large_files');
    expect(li).toBeDefined();
    expect(li!.recoverableBytes).toBe(18 * GB);
    expect(li!.affectedPaths).toContain('C:\\a.iso');
  });

  it('duplicate insight computes recoverable bytes as all-but-one copy per group', () => {
    const group = {
      size: 100 * MB,
      hash: 'x',
      totalSize: 300 * MB,
      files: [
        { name: 'c1', path: 'C:\\c1', kind: 'file' as const, size: 100 * MB, modified: 0 },
        { name: 'c2', path: 'C:\\c2', kind: 'file' as const, size: 100 * MB, modified: 0 },
        { name: 'c3', path: 'C:\\c3', kind: 'file' as const, size: 100 * MB, modified: 0 }
      ]
    };
    const insights = buildInsightsFromData(base({ duplicateGroups: [group] }));
    const dup = insights.find((i) => i.kind === 'duplicates');
    expect(dup).toBeDefined();
    expect(dup!.recoverableBytes).toBe(200 * MB);
    // The keeper copy is never listed as recoverable.
    expect(dup!.affectedPaths).not.toContain('C:\\c1');
    expect(dup!.affectedPaths).toHaveLength(2);
    expect(dup!.confidence).toBe('high'); // hash-based
  });

  it('cleanup recommendation reflects real candidates', () => {
    const candidates = [
      { path: 'C:\\big.dat', name: 'big.dat', size: 2 * GB, modified: 0, category: 'large' as const, reason: 'Large file' },
      { path: 'C:\\tmp.tmp', name: 'tmp.tmp', size: 50 * MB, modified: 0, category: 'temp' as const, reason: 'Temporary file' }
    ];
    const insights = buildInsightsFromData(base({ cleanup: { candidates, truncated: false } }));
    const ci = insights.find((i) => i.kind === 'cleanup_opportunities');
    expect(ci).toBeDefined();
    expect(ci!.recoverableBytes).toBe(2 * GB + 50 * MB);
  });
});

describe('Phase 20 — overlap-safe recovery calculation', () => {
  it('counts a file in two categories ONCE for the unique total', () => {
    const shared = 'C:\\installer.exe';
    const insights = [
      insight({ id: 'a', kind: 'large_files', recoverableBytes: 500 * MB, affectedPaths: [shared], _recoveryPaths: [{ path: shared, bytes: 500 * MB }] }),
      insight({ id: 'b', kind: 'old_installers', recoverableBytes: 500 * MB, affectedPaths: [shared], _recoveryPaths: [{ path: shared, bytes: 500 * MB }] })
    ];
    const summary = recoverySummary(insights);
    expect(summary.grossBytes).toBe(1000 * MB);
    // The same real file is listed by both categories — counted once.
    expect(summary.uniqueBytes).toBe(500 * MB);
    expect(summary.overlapBytes).toBe(500 * MB);
    expect(summary.explanation).toMatch(/counted in more than one category/i);
  });

  it('reports a clean explanation when categories do not overlap', () => {
    const insights = [
      insight({ id: 'a', kind: 'large_files', recoverableBytes: 500 * MB, affectedPaths: ['C:\\x.bin'], _recoveryPaths: [{ path: 'C:\\x.bin', bytes: 500 * MB }] }),
      insight({ id: 'b', kind: 'recycle_bin', recoverableBytes: 100 * MB, affectedPaths: [], _recoveryPaths: [{ path: 'Recycle Bin', bytes: 100 * MB }] })
    ];
    const summary = recoverySummary(insights);
    expect(summary.grossBytes).toBe(600 * MB);
    expect(summary.uniqueBytes).toBe(600 * MB);
    expect(summary.overlapBytes).toBe(0);
    expect(summary.explanation).toMatch(/each counted once/);
  });
});

describe('Phase 20 — ranking (severity → impact → confidence)', () => {
  it('ranks critical pressure above large duplicates above low organization', () => {
    const ordered = rankInsights([
      insight({ id: 'low', kind: 'organization', severity: 'low', recoverableBytes: 0 }),
      insight({ id: 'dup', kind: 'duplicates', severity: 'high', recoverableBytes: 14 * GB }),
      insight({ id: 'crit', kind: 'storage_pressure', severity: 'critical', recoverableBytes: 0 })
    ]);
    expect(ordered.map((i) => i.id)).toEqual(['crit', 'dup', 'low']);
  });

  it('breaks ties by recoverable bytes', () => {
    const ordered = rankInsights([
      insight({ id: 'small', kind: 'old_installers', severity: 'high', recoverableBytes: 1 * GB }),
      insight({ id: 'big', kind: 'duplicates', severity: 'high', recoverableBytes: 14 * GB })
    ]);
    expect(ordered[0].id).toBe('big');
  });
});

describe('Phase 20 — insufficient data is reported, never guessed', () => {
  it('says so when there is no accessible drive', async () => {
    const deps = stubDeps({ drives: [{ letter: 'Z', path: 'Z:\\', label: 'Z:', available: false, kind: 'unknown' as const }] });
    const snap = await refreshCopilot(deps);
    expect(snap.insufficient.some((n) => /no accessible drive/i.test(n))).toBe(true);
  });

  it('says so when the storage trend has no history', async () => {
    const deps = stubDeps({ trend: { samples: 0, growthPerDay: null, daysToLow: null, unavailableReason: 'No historical measurements yet' } });
    const snap = await refreshCopilot(deps);
    expect(snap.insufficient.some((n) => /not enough history/i.test(n))).toBe(true);
  });
});

describe('Phase 20 — dismiss / ignore / suppress', () => {
  it('dismiss removes ONE insight (session-scoped)', async () => {
    const deps = stubDeps({ pressure: true, dupBytes: 5 * GB });
    await refreshCopilot(deps);
    const before = getCopilotSnapshot().insights;
    expect(before.length).toBeGreaterThanOrEqual(2);
    const pressure = before.find((i) => i.kind === 'storage_pressure');
    const after = dismissInsight(pressure!.id);
    expect(after.insights.some((i) => i.id === pressure!.id)).toBe(false);
    expect(after.insights.some((i) => i.kind === 'duplicates')).toBe(true);
  });

  it('ignoreKind suppresses an entire category persistently', async () => {
    const deps = stubDeps({ pressure: true, dupBytes: 5 * GB });
    await refreshCopilot(deps);
    const after = await ignoreKind('storage_pressure');
    expect(after.suppressedKinds).toContain('storage_pressure');
    expect(after.insights.some((i) => i.kind === 'storage_pressure')).toBe(false);
  });
});

describe('Phase 20 — NL commands resolve "this" honestly', () => {
  it('asks for clarification when no insight is active', async () => {
    const deps = stubDeps({});
    await refreshCopilot(deps); // no insights in the fixture
    const res = await copilotRespond('Fix this', {}, deps);
    expect(res.action).toBe('clarify');
    expect(res.message).toMatch(/no active insight/i);
  });

  it('"Fix this" builds a plan whose request carries the REAL paths', async () => {
    const deps = stubDeps({ dupBytes: 5 * GB });
    await refreshCopilot(deps);
    const res = await copilotRespond('Fix this', {}, deps);
    expect(res.action).toBe('approve');
    expect(res.plan).toBeDefined();
    expect(res.plan!.agentRequestText).toContain('Recycle Bin');
    expect(res.plan!.agentRequestText).toContain('C:\\dup\\d2.bin');
    expect(res.plan!.affectedPaths.length).toBeGreaterThan(0);
  });

  it('"Show me the files" resolves the real first affected path', async () => {
    const deps = stubDeps({ dupBytes: 5 * GB });
    await refreshCopilot(deps);
    const res = await copilotRespond('Show me the files', {}, deps);
    expect(res.action).toBe('show_files');
    expect(res.navigatePath?.startsWith('C:\\')).toBe(true);
  });

  it('"Why is this happening?" explains with real evidence', async () => {
    const deps = stubDeps({ pressure: true });
    await refreshCopilot(deps);
    const res = await copilotRespond('Why is this happening?', {}, deps);
    expect(res.action).toBe('explain');
    expect(res.message).toMatch(/used|free|full/i);
  });

  it('"Don\'t show me this again" suppresses the category (explicit request)', async () => {
    const deps = stubDeps({ pressure: true });
    await refreshCopilot(deps);
    const res = await copilotRespond("don't show me this again", {}, deps);
    expect(res.action).toBe('none');
    expect(res.snapshot.suppressedKinds).toContain('storage_pressure');
  });

  it('"Ignore this" dismisses the active insight', async () => {
    const deps = stubDeps({ pressure: true });
    await refreshCopilot(deps);
    const before = getCopilotSnapshot().insights.length;
    const res = await copilotRespond('Ignore this', {}, deps);
    expect(res.snapshot.insights.length).toBeLessThan(before);
  });

  it('"Fix my storage" refreshes and proposes the top real insight', async () => {
    const deps = stubDeps({ pressure: true, dupBytes: 5 * GB });
    const res = await copilotRespond('Fix my storage', {}, deps);
    expect(res.action).toBe('approve');
    expect(res.plan).toBeDefined();
    // The plan routes through the Agent (never direct filesystem access).
    expect(res.plan!.agentRequestText.length).toBeGreaterThan(0);
  });

  it('"Fix my storage" with no evidence asks honestly instead of guessing', async () => {
    const deps = stubDeps({});
    const res = await copilotRespond('Fix my storage', {}, deps);
    expect(res.action).toBe('clarify');
    expect(res.message).toMatch(/nothing to fix/i);
  });

  it('memory integration: "analyze my projects" resolves the remembered folder', async () => {
    const memRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'afm-copilot-mem-'));
    const deps = stubDeps({}, { memPath: memRoot });
    const res = await copilotRespond('analyze my projects', {}, deps);
    expect(res.snapshot.scannedScopes.some((s) => s === memRoot)).toBe(true);
    await fsp.rm(memRoot, { recursive: true, force: true });
  });
});

describe('Phase 20 — automation recommendation + vision honesty', () => {
  it('recommends automation only with real evidence and no existing coverage', async () => {
    const home = await fsp.mkdtemp(path.join(os.tmpdir(), 'afm-copilot-dl-'));
    const downloads = path.join(home, 'Downloads');
    await fsp.mkdir(downloads);
    for (let i = 0; i < 25; i += 1) {
      await fsp.writeFile(path.join(downloads, `f${i}.txt`), 'x');
    }
    const deps = stubDeps({}, { downloadsDir: downloads, homeDir: home });
    const snap = await refreshCopilot(deps);
    const auto = snap.insights.find((i) => i.kind === 'automation_opportunity');
    expect(auto).toBeDefined();
    expect(auto!.confidence).toBe('high');
    // The plan is a DRAFT — never a silent creation.
    const plan = await buildActionPlan(auto!);
    expect(plan.automationDraft).toBeDefined();
    expect(plan.agentRequestText).toBe('');
    await fsp.rm(home, { recursive: true, force: true });
  });

  it('does NOT recommend automation when one already covers Downloads', async () => {
    const home = await fsp.mkdtemp(path.join(os.tmpdir(), 'afm-copilot-dl2-'));
    const downloads = path.join(home, 'Downloads');
    await fsp.mkdir(downloads);
    for (let i = 0; i < 25; i += 1) {
      await fsp.writeFile(path.join(downloads, `f${i}.txt`), 'x');
    }
    const deps = stubDeps({}, { downloadsDir: downloads, automationScope: downloads, homeDir: home });
    const snap = await refreshCopilot(deps);
    expect(snap.insights.some((i) => i.kind === 'automation_opportunity')).toBe(false);
    await fsp.rm(home, { recursive: true, force: true });
  });

  it('reports the honest vision state and never fabricates a visual insight', async () => {
    const deps = stubDeps({ pressure: true });
    const snap = await refreshCopilot(deps);
    expect(snap.visionConfigured).toBe(false); // no provider in tests
    expect(snap.insights.some((i) => i.kind.includes('vision'))).toBe(false);
  });
});

describe('Phase 20 — real data calculation from a disposable fixture', () => {
  it('collectInsightData + buildInsightsFromData produce exact real numbers', async () => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'afm-copilot-real-'));
    const big = path.join(root, 'big.iso');
    await fsp.writeFile(big, Buffer.alloc(600 * MB));
    // A genuine duplicate pair (same content → same hash).
    const d1 = path.join(root, 'dup-a.txt');
    const d2 = path.join(root, 'dup-b.txt');
    const content = 'duplicate-content-' + Math.random();
    await fsp.writeFile(d1, content);
    await fsp.writeFile(d2, content);
    const oldTime = Date.now() - 200 * 24 * 60 * 60 * 1000;
    await fsp.writeFile(path.join(root, 'setup-old.exe'), Buffer.alloc(30 * MB));
    const oldExe = path.join(root, 'setup-old.exe');
    // atime = now (valid), mtime = 200 days ago (>= creation time rules).
    await fsp.utimes(oldExe, new Date(), new Date(oldTime));

    const deps: CopilotDeps = {
      ...stubDeps({ drives: [drive('C', 50 * GB, 100 * GB)] }),
      largestFiles: (r) => import('../src/main/agent/intelligence').then((m) => m.largestFiles(r, 15)),
      duplicateCandidates: (r) => import('../src/main/agent/intelligence').then((m) => m.duplicateCandidates(r)),
      findCleanupCandidates: (r) => import('../src/main/analytics').then((m) => m.findCleanupCandidates(r)),
      oldFiles: (r, days) => import('../src/main/agent/intelligence').then((m) => m.oldFiles(r, days)),
      recentFiles: (r, n) => import('../src/main/agent/intelligence').then((m) => m.recentFiles(r, n)),
      largestFolders: (r, n) => import('../src/main/agent/intelligence').then((m) => m.largestFolders(r, n)),
      folderStats: async (r) => {
        const a = await import('../src/main/analytics');
        const res = await a.analyzeDirectory(r);
        return res.ok && res.data
          ? { fileCount: res.data.totalFiles, dirCount: res.data.totalDirs, totalSize: res.data.totalSize, truncated: res.data.truncated }
          : { fileCount: 0, dirCount: 0, totalSize: 0, truncated: false };
      },
      homeDir: () => path.join(os.tmpdir(), 'afm-copilot-nohome-' + process.pid)
    };
    const data = await collectInsightData(deps, { root });
    expect(data.largeFiles.length).toBeGreaterThanOrEqual(1);
    expect(data.largeFiles.some((f) => f.path === big && f.size === 600 * MB)).toBe(true);
    expect(data.duplicateGroups.length).toBeGreaterThanOrEqual(1);
    expect(data.oldInstallers.some((f) => f.path === oldExe)).toBe(true);
    const insights = buildInsightsFromData(data);
    const large = insights.find((i) => i.kind === 'large_files');
    expect(large).toBeDefined();
    expect(large!.recoverableBytes).toBeGreaterThanOrEqual(600 * MB);
    await fsp.rm(root, { recursive: true, force: true });
  });
});

// ---------------------------------------------------------------------------
// Fixture deps builder
// ---------------------------------------------------------------------------

function stubDeps(
  opts: {
    pressure?: boolean;
    dupBytes?: number;
    drives?: DriveInfo[];
    trend?: { samples: number; growthPerDay: number | null; daysToLow: number | null; unavailableReason: string | null };
  },
  extra: { memPath?: string; downloadsDir?: string; automationScope?: string; homeDir?: string } = {}
): CopilotDeps {
  const drives: DriveInfo[] = opts.drives ?? (opts.pressure ? [drive('C', 94 * GB, 100 * GB)] : [drive('C', 50 * GB, 100 * GB)]);
  const dupGroups = opts.dupBytes
    ? [{
        size: opts.dupBytes / 2,
        hash: 'h',
        totalSize: opts.dupBytes,
        files: [
          { name: 'd1', path: 'C:\\dup\\d1.bin', kind: 'file' as const, size: opts.dupBytes / 2, modified: 0 },
          { name: 'd2', path: 'C:\\dup\\d2.bin', kind: 'file' as const, size: opts.dupBytes / 2, modified: 0 }
        ]
      }]
    : [];
  const home = extra.homeDir ?? (extra.downloadsDir ? path.dirname(extra.downloadsDir) : path.join(os.tmpdir(), 'afm-copilot-home-' + process.pid));
  return {
    getDrives: async () => drives,
    largestFiles: async () => [],
    duplicateCandidates: async () => dupGroups,
    findCleanupCandidates: async () => ({ ok: true, data: { rootDir: 'C:\\', candidates: [], truncated: false } }),
    oldFiles: async () => [],
    recentFiles: async () => [],
    largestFolders: async () => ({ folders: [], truncated: false }),
    folderStats: async (r) => {
      if (extra.downloadsDir && r.toLowerCase() === extra.downloadsDir.toLowerCase()) {
        const names = await fsp.readdir(r).catch(() => [] as string[]);
        return { fileCount: names.length, dirCount: 0, totalSize: 0, truncated: false };
      }
      return { fileCount: 0, dirCount: 0, totalSize: 0, truncated: false };
    },
    listRecycleBin: async () => ({ ok: true, data: [] }),
    storageTrend: async () => ({
      ok: true,
      data: opts.trend ?? { samples: 3, growthPerDay: 0, daysToLow: null, unavailableReason: null }
    }),
    listAutomations: async () =>
      extra.automationScope
        ? [{ id: 'a1', name: 'Downloads analysis', description: '', trigger: { kind: 'weekly', day: 0, at: '09:00' }, action: 'cleanup_report', scopeDir: extra.automationScope, enabled: true, policy: 'report_only', createdAt: 0, lastRun: null, lastStatus: null, lastOutcome: null, runCount: 0 }]
        : [],
    resolveMemoryPath: async (q) => (q.includes('project') ? extra.memPath ?? null : null),
    visionConfigured: () => false,
    homeDir: () => home
  };
}
