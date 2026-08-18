import { describe, it, expect } from 'vitest';
import * as path from 'node:path';
import { search, type SearchFs } from '../src/main/search';

// ---------------------------------------------------------------------------
// Deterministic deep-search tests against a MOCKED filesystem.
//
// The mocked fs lets us simulate a very large PC tree (millions of entries),
// inaccessible directories, junction/reparse loops and mid-run cancellation —
// fast and deterministically, without touching the real disk. The engine under
// test is src/main/search.ts: a controlled directory work-queue drained by a
// bounded worker pool with realpath-keyed loop protection.
//
// Coverage (17 scenarios): deep nesting, multi-branch, multi-drive, OneDrive
// nesting + overlap dedup, millions-of-entries simulation, inaccessible dirs,
// junction loops, duplicate-path prevention, complete traversal, partial/
// truncated reporting, cancellation, result pagination, exact-name ranking,
// fuzzy matching, extension / size / date filters.
// ---------------------------------------------------------------------------

const SEP = path.sep;

/** Normalize a path to the platform separator (keeps drive roots like "C:\"). */
function norm(p: string): string {
  let n = p.replace(/[\\/]+/g, SEP);
  if (n.length > 3 && n.endsWith(SEP)) n = n.slice(0, -1);
  return n;
}

class MockFs implements SearchFs {
  private dirs = new Map<string, Set<string>>();
  private files = new Map<string, { size: number; mtimeMs: number }>();
  private inaccessible = new Set<string>();
  private junctions = new Map<string, string>();
  private readonly delayMs: number;

  constructor(opts: { delayMs?: number } = {}) {
    this.delayMs = opts.delayMs ?? 0;
  }

  private sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

  /** Resolve junction links to their canonical target (longest prefix wins). */
  resolve(p: string): string {
    const n = norm(p);
    const parts = n.split(SEP);
    for (let i = parts.length; i >= 1; i -= 1) {
      const prefix = parts.slice(0, i).join(SEP);
      const mapped = this.junctions.get(prefix);
      if (mapped !== undefined) {
        const rest = parts.slice(i).join(SEP);
        return this.resolve(rest ? `${mapped}${SEP}${rest}` : mapped);
      }
    }
    return n;
  }

  private ensureDir(p: string): void {
    const n = norm(p);
    if (this.dirs.has(n)) return;
    this.dirs.set(n, new Set());
    const parent = path.dirname(n);
    if (parent !== n) {
      this.ensureDir(parent);
      this.dirs.get(parent)!.add(path.basename(n));
    }
  }

  addDir(p: string): this {
    this.ensureDir(p);
    return this;
  }

  addFile(p: string, size = 100, mtimeMs = 1700000000000): this {
    const n = norm(p);
    const parent = path.dirname(n);
    this.ensureDir(parent);
    this.dirs.get(parent)!.add(path.basename(n));
    this.files.set(n, { size, mtimeMs });
    return this;
  }

  /** readdir throws for this directory (permissions / disconnected drive). */
  makeInaccessible(p: string): this {
    this.inaccessible.add(norm(p));
    return this;
  }

  /** A junction/reparse-style link whose realpath resolves to `target`. */
  addJunction(link: string, target: string): this {
    const l = norm(link);
    this.junctions.set(l, norm(target));
    this.ensureDir(l); // register as a visible directory
    return this;
  }

  async realpath(p: string): Promise<string> {
    if (this.delayMs) await this.sleep(this.delayMs);
    return this.resolve(p);
  }

  async readdir(p: string): Promise<string[]> {
    if (this.delayMs) await this.sleep(this.delayMs);
    const n = this.resolve(norm(p));
    if (this.inaccessible.has(n)) throw new Error('EPERM: access denied');
    const kids = this.dirs.get(n);
    if (!kids) throw new Error('ENOENT');
    return [...kids];
  }

  async stat(p: string): Promise<{ size: number; mtimeMs: number; isDirectory(): boolean }> {
    if (this.delayMs) await this.sleep(this.delayMs);
    const n = this.resolve(norm(p));
    const f = this.files.get(n);
    if (f) return { size: f.size, mtimeMs: f.mtimeMs, isDirectory: () => false };
    if (this.dirs.has(n)) return { size: 0, mtimeMs: 0, isDirectory: () => true };
    throw new Error('ENOENT');
  }
}

/**
 * A VIRTUAL tree that materializes nothing: every directory generates its
 * children deterministically from the path. `width` dirs + `filesPerDir` files
 * per level, `dirDepth` directory levels below the root — so a small config
 * represents a machine with millions of entries in constant memory.
 */
function generatedFs(
  root: string,
  opts: { width: number; dirDepth: number; filesPerDir: number }
): SearchFs {
  const rootKey = norm(root);
  const { width, dirDepth, filesPerDir } = opts;
  const depthOf = (p: string): number => {
    const n = norm(p);
    if (n === rootKey) return 0;
    if (!n.startsWith(rootKey)) return -1;
    const rest = n.slice(rootKey.length).replace(/^[\\/]+/, '');
    return rest ? rest.split(SEP).length : 0;
  };
  const names = (withDirs: boolean): string[] => {
    const out: string[] = [];
    if (withDirs) for (let i = 0; i < width; i += 1) out.push(`d${i}`);
    for (let i = 0; i < filesPerDir; i += 1) out.push(`f${i}.txt`);
    return out;
  };
  return {
    realpath: async (p) => norm(p),
    readdir: async (p) => {
      const d = depthOf(norm(p));
      if (d < 0) throw new Error('ENOENT');
      return names(d < dirDepth);
    },
    stat: async (p) => {
      const base = path.basename(norm(p));
      const isDir = /^d\d+$/.test(base);
      return { size: isDir ? 0 : 100, mtimeMs: 1700000000000, isDirectory: () => isDir };
    }
  };
}

const DRIVE_C = path.join('C:', path.sep);
const ROOT = path.join(DRIVE_C, 'root');

describe('deep search — deep nesting and multiple branches', () => {
  it('1. reaches a deeply nested file (far beyond the old depth-6 cap)', async () => {
    const fs = new MockFs();
    // 40 levels of nesting (mock fs has no path-length limits).
    const deepParts = Array.from({ length: 40 }, (_, i) => `n${i}`);
    fs.addFile(path.join(ROOT, ...deepParts, 'needle.txt'));
    fs.addFile(path.join(ROOT, 'shallow', 'needle.txt'));

    // Exact-filename queries lift the depth cap to 64 — the file at depth 40 is found.
    const exact = await search({ rootDir: ROOT, query: 'needle.txt', limit: 100 }, { fs });
    expect(exact.ok).toBe(true);
    expect(exact.data!.totalFound).toBe(2);
    expect(exact.data!.complete).toBe(true);

    // A fuzzy query with the default cap (32) still reaches depth 20 — well
    // beyond the old hardcoded depth-6 limit.
    const mid = Array.from({ length: 20 }, (_, i) => `m${i}`);
    fs.addFile(path.join(ROOT, ...mid, 'deep-target.dat'));
    const fuzzy = await search({ rootDir: ROOT, query: 'deep-target', limit: 100 }, { fs });
    expect(fuzzy.ok).toBe(true);
    expect(fuzzy.data!.matches.some((m) => m.path.endsWith('deep-target.dat'))).toBe(true);
  });

  it('2. finds matching files in multiple different branches', async () => {
    const fs = new MockFs();
    fs.addFile(path.join(ROOT, 'alpha', 'budget-2026.xlsx'));
    fs.addFile(path.join(ROOT, 'beta', 'sub', 'deep', 'budget-2026.xlsx'));
    fs.addFile(path.join(ROOT, 'gamma', 'budget-2026.pdf'));
    fs.addFile(path.join(ROOT, 'unrelated.txt'));

    const res = await search({ rootDir: ROOT, query: 'budget-2026', limit: 100 }, { fs });
    expect(res.ok).toBe(true);
    expect(res.data!.totalFound).toBe(3);
    const paths = res.data!.matches.map((m) => m.path).sort();
    expect(paths).toEqual([
      path.join(ROOT, 'alpha', 'budget-2026.xlsx'),
      path.join(ROOT, 'beta', 'sub', 'deep', 'budget-2026.xlsx'),
      path.join(ROOT, 'gamma', 'budget-2026.pdf')
    ]);
    expect(res.data!.complete).toBe(true);
  });
});

describe('deep search — multiple drives / OneDrive', () => {
  it('3. searches multiple drive roots in one traversal with correct totals', async () => {
    const fs = new MockFs();
    fs.addFile(path.join(DRIVE_C, 'a.pdf'));
    fs.addFile(path.join(DRIVE_C, 'proj', 'b.pdf'));
    const driveD = path.join('D:', path.sep);
    fs.addFile(path.join(driveD, 'c.pdf'));
    fs.addFile(path.join(driveD, 'x', 'd.pdf'));

    const res = await search({ roots: [DRIVE_C, driveD], rootDir: DRIVE_C, query: '', ext: 'pdf', limit: 100 }, { fs });
    expect(res.ok).toBe(true);
    expect(res.data!.totalFound).toBe(4);
    expect(res.data!.matches).toHaveLength(4);
    expect(res.data!.complete).toBe(true);
    expect(res.data!.scannedItems).toBe(4 + 2); // 4 files + 2 dirs (proj, x)
  });

  it('4. searches a nested OneDrive root inside C:\\ without double-counting', async () => {
    const fs = new MockFs();
    const onedrive = path.join(DRIVE_C, 'Users', 'saksh', 'OneDrive');
    fs.addFile(path.join(DRIVE_C, 'Users', 'saksh', 'desktop.txt'));
    fs.addFile(path.join(onedrive, 'Documents', 'GOOGLE', 'Pass_Mgmr.txt'));
    fs.addFile(path.join(onedrive, 'Documents', 'GOOGLE', 'report.pdf'));
    fs.addFile(path.join(DRIVE_C, 'Windows', 'win.ini'));

    // "This PC": C:\ is walked (it contains the OneDrive tree) AND the OneDrive
    // root is listed as its own root. The shared visited set must prevent the
    // OneDrive files from being returned twice.
    const res = await search(
      { roots: [DRIVE_C, onedrive], rootDir: DRIVE_C, query: '', includeFiles: true, limit: 1000 },
      { fs }
    );
    expect(res.ok).toBe(true);
    expect(res.data!.complete).toBe(true);
    const passMatches = res.data!.matches.filter((m) => m.name === 'Pass_Mgmr.txt');
    expect(passMatches).toHaveLength(1);
    // Every file is present exactly once.
    expect(res.data!.totalFound).toBe(4);
  });
});

describe('deep search — scale, resource limits and honest reporting', () => {
  it('5a. traverses a large tree past 20,000 entries to completion (no small cap)', async () => {
    // ~122k entries (11,111 dirs + 111,110 files at 5 levels) — the old engine
    // capped at 20,000 entries and depth 6; this must drain completely.
    const fs = generatedFs(ROOT, { width: 10, dirDepth: 4, filesPerDir: 10 });
    const res = await search({ rootDir: ROOT, query: '', ext: 'txt', limit: 200 }, { fs });
    expect(res.ok).toBe(true);
    const d = res.data!;
    expect(d.scannedItems).toBeGreaterThan(20_000);
    expect(d.totalFound).toBe(111_110);
    expect(d.complete).toBe(true);
    expect(d.truncated).toBe(false);
    expect(d.matches).toHaveLength(200);
    expect(d.hasMore).toBe(true);
  });

  it('5b. simulates a multi-million-entry PC tree — stops only at the documented resource limit, reported honestly', async () => {
    // The generated tree represents a machine with ~107 MILLION entries
    // (width 40 × depth 4). visitBudget is a documented resource safety limit,
    // not the search mechanism: the traversal runs well past the old 20,000
    // cap and then reports truncation honestly instead of claiming a full scan.
    const fs = generatedFs(ROOT, { width: 40, dirDepth: 4, filesPerDir: 40 });
    const res = await search({ rootDir: ROOT, query: '', ext: 'txt', limit: 200, visitBudget: 150_000 }, { fs });
    expect(res.ok).toBe(true);
    const d = res.data!;
    expect(d.scannedItems).toBeGreaterThan(20_000); // no 20k cap
    expect(d.scannedItems).toBeGreaterThanOrEqual(150_000);
    expect(d.scannedItems).toBeLessThanOrEqual(160_000); // small concurrency slack
    expect(d.truncated).toBe(true);
    expect(d.complete).toBe(false); // NEVER claimed complete when truncated
  });

  it('6. skips inaccessible directories but keeps searching every other branch, and reports them', async () => {
    const fs = new MockFs();
    fs.addFile(path.join(ROOT, 'ok1', 'found.txt'));
    fs.addFile(path.join(ROOT, 'ok2', 'sub', 'also-found.txt'));
    fs.addDir(path.join(ROOT, 'locked'));
    fs.addFile(path.join(ROOT, 'locked', 'hidden.txt'));
    fs.makeInaccessible(path.join(ROOT, 'locked'));
    fs.addFile(path.join(ROOT, 'after', 'tail.txt'));

    const res = await search({ rootDir: ROOT, query: '', ext: 'txt', limit: 100 }, { fs });
    expect(res.ok).toBe(true);
    const names = res.data!.matches.map((m) => m.name).sort();
    expect(names).toEqual(['also-found.txt', 'found.txt', 'tail.txt']); // hidden.txt skipped, others continue
    expect(res.data!.inaccessibleCount).toBe(1);
    expect(res.data!.complete).toBe(false); // inaccessible location → never "complete"
    expect(res.data!.truncated).toBe(false);
  });

  it('7. terminates through a junction/reparse loop (no infinite descent, no double count)', async () => {
    const fs = new MockFs();
    fs.addFile(path.join(ROOT, 'docs', 'a.txt'));
    fs.addFile(path.join(ROOT, 'docs', 'b.txt'));
    // docs/loop → docs: the classic ancestor loop a naive DFS would follow forever.
    fs.addJunction(path.join(ROOT, 'docs', 'loop'), path.join(ROOT, 'docs'));

    const res = await search({ rootDir: ROOT, query: '', ext: 'txt', limit: 100 }, { fs });
    expect(res.ok).toBe(true);
    expect(res.data!.totalFound).toBe(2); // a.txt + b.txt exactly once
    expect(res.data!.complete).toBe(true);
    expect(res.data!.truncated).toBe(false);
  });

  it('8. prevents duplicate paths across overlapping roots and junction aliases', async () => {
    const fs = new MockFs();
    const canon = path.join(ROOT, 'canonical');
    fs.addFile(path.join(canon, 'only.txt'));
    // A junction alias inside the tree pointing at the canonical dir.
    fs.addJunction(path.join(ROOT, 'alias-to-canonical'), canon);
    // Overlapping roots: the parent tree AND the canonical dir itself.
    const res = await search(
      { roots: [ROOT, canon], rootDir: ROOT, query: '', ext: 'txt', limit: 100 },
      { fs }
    );
    expect(res.ok).toBe(true);
    const matches = res.data!.matches.filter((m) => m.name === 'only.txt');
    expect(matches).toHaveLength(1);
    expect(res.data!.complete).toBe(true);
  });

  it('9. reports a complete traversal (queue drained) with real scanned counts', async () => {
    const fs = new MockFs();
    fs.addFile(path.join(ROOT, 'a', '1.txt'));
    fs.addFile(path.join(ROOT, 'a', '2.txt'));
    fs.addFile(path.join(ROOT, 'b', 'sub', '3.txt'));
    fs.addFile(path.join(ROOT, 'c.txt'));

    const res = await search({ rootDir: ROOT, query: '', ext: 'txt', limit: 100 }, { fs });
    expect(res.ok).toBe(true);
    const d = res.data!;
    expect(d.complete).toBe(true);
    expect(d.cancelled).toBe(false);
    expect(d.truncated).toBe(false);
    expect(d.inaccessibleCount).toBe(0);
    expect(d.scannedItems).toBe(4 + 3); // 4 files + a, b, sub dirs
    expect(d.scannedDirs).toBe(4); // root + a + b + sub
    expect(d.totalFound).toBe(4);
  });

  it('10. partial traversal: a cancelled/truncated search is never reported complete', async () => {
    // resource-limit truncation (covered in 5b) — here the inaccessible case:
    const fs = new MockFs();
    fs.addFile(path.join(ROOT, 'x.txt'));
    fs.addDir(path.join(ROOT, 'gone'));
    fs.makeInaccessible(path.join(ROOT, 'gone'));
    const res = await search({ rootDir: ROOT, query: '', ext: 'txt', limit: 100 }, { fs });
    expect(res.data!.complete).toBe(false);
    expect(res.data!.totalFound).toBe(1);
  });
});

describe('deep search — cancellation', () => {
  it('11. stops traversal cleanly when cancelled, returns partial results, and leaves the engine reusable', async () => {
    // Spread the files across many directories: the queue processes them in
    // parallel (so progress events fire between directories) and cancellation
    // can interrupt mid-run. Each fs call is slowed 5ms so the run is long
    // enough to cancel deterministically.
    const fs = new MockFs({ delayMs: 5 });
    for (let d = 0; d < 100; d += 1) {
      for (let i = 0; i < 15; i += 1) fs.addFile(path.join(ROOT, `dir${d}`, `f${i}.txt`));
    }

    const signal = { aborted: false };
    const res = await search(
      { rootDir: ROOT, query: '', ext: 'txt', limit: 200, concurrency: 8, visitBudget: 1_000_000 },
      { fs, signal, onProgress: (p) => {
        if (p.scannedItems > 50) signal.aborted = true;
      } }
    );
    expect(res.ok).toBe(true);
    const d = res.data!;
    expect(d.cancelled).toBe(true);
    expect(d.complete).toBe(false);
    expect(d.totalFound).toBeGreaterThan(0); // partial results returned
    expect(d.totalFound).toBeLessThan(1500); // NOT the full count — honestly partial
    expect(d.scannedItems).toBeLessThan(1500);

    // The engine is not corrupted by cancellation: a fresh search on the same
    // mock filesystem completes normally.
    const again = await search({ rootDir: ROOT, query: '', ext: 'txt', limit: 200 }, { fs });
    expect(again.data!.complete).toBe(true);
    expect(again.data!.cancelled).toBe(false);
    expect(again.data!.totalFound).toBe(1500);
  });
});

describe('deep search — result pagination and ranking', () => {
  it('12. counts every match but returns only the first page ("Showing 200 of 4,832")', async () => {
    const fs = new MockFs();
    for (let i = 0; i < 5000; i += 1) fs.addFile(path.join(ROOT, 'pics', `photo-${i}.jpg`));
    fs.addFile(path.join(ROOT, 'pics', 'other.txt'));

    const res = await search({ rootDir: ROOT, query: '', ext: 'jpg', limit: 200 }, { fs });
    expect(res.ok).toBe(true);
    const d = res.data!;
    expect(d.totalFound).toBe(5000); // real total — never the capped count
    expect(d.matches).toHaveLength(200); // first page only
    expect(d.hasMore).toBe(true);
    expect(d.complete).toBe(true); // traversal itself was NOT stopped by the limit
  });

  it('13. ranks exact filename matches first but still returns every other match', async () => {
    const fs = new MockFs();
    fs.addFile(path.join(ROOT, 'aaa.zip'));
    fs.addFile(path.join(ROOT, 'x-report.pdf'));
    fs.addFile(path.join(ROOT, 'sub', 'report.pdf')); // discovered last in traversal order
    fs.addFile(path.join(ROOT, 'other.txt'));

    const res = await search({ rootDir: ROOT, query: 'report.pdf', limit: 100 }, { fs });
    expect(res.ok).toBe(true);
    const d = res.data!;
    expect(d.totalFound).toBe(2); // report.pdf + x-report.pdf
    // The exact-name match outranks the fuzzy one even though it was found later.
    expect(d.matches[0].name).toBe('report.pdf');
    expect(d.matches[1].name).toBe('x-report.pdf');
  });

  it('14. fuzzy filename matching stays intact (case-insensitive substring)', async () => {
    const fs = new MockFs();
    fs.addFile(path.join(ROOT, 'Resume.pdf'));
    fs.addFile(path.join(ROOT, 'resume_2026.docx'));
    fs.addFile(path.join(ROOT, 'Saksh_Resume.pdf'));
    fs.addFile(path.join(ROOT, 'My Resume Final.docx'));
    fs.addFile(path.join(ROOT, 'notes.txt'));

    const res = await search({ rootDir: ROOT, query: 'resume', limit: 100 }, { fs });
    expect(res.ok).toBe(true);
    const names = res.data!.matches.map((m) => m.name).sort();
    expect(names).toEqual(['My Resume Final.docx', 'Resume.pdf', 'Saksh_Resume.pdf', 'resume_2026.docx']);
  });
});

describe('deep search — conventional filters apply natively during traversal', () => {
  it('15. extension filtering', async () => {
    const fs = new MockFs();
    fs.addFile(path.join(ROOT, 'a.pdf'));
    fs.addFile(path.join(ROOT, 'b.txt'));
    fs.addFile(path.join(ROOT, 'sub', 'c.PDF')); // case-insensitive ext
    const res = await search({ rootDir: ROOT, query: '', ext: 'pdf', limit: 100 }, { fs });
    expect(res.data!.matches.map((m) => m.name).sort()).toEqual(['a.pdf', 'c.PDF']);
  });

  it('16. size filtering (min / max)', async () => {
    const fs = new MockFs();
    fs.addFile(path.join(ROOT, 'small.txt'), 100);
    fs.addFile(path.join(ROOT, 'big.txt'), 5000);
    fs.addFile(path.join(ROOT, 'huge.txt'), 90_000);
    const min = await search({ rootDir: ROOT, query: '', minSize: 1000, limit: 100 }, { fs });
    expect(min.data!.matches.map((m) => m.name).sort()).toEqual(['big.txt', 'huge.txt']);
    const max = await search({ rootDir: ROOT, query: '', maxSize: 1000, limit: 100 }, { fs });
    expect(max.data!.matches.map((m) => m.name)).toEqual(['small.txt']);
    const both = await search({ rootDir: ROOT, query: '', minSize: 1000, maxSize: 10_000, limit: 100 }, { fs });
    expect(both.data!.matches.map((m) => m.name)).toEqual(['big.txt']);
  });

  it('17. modified-date filtering (min / max)', async () => {
    const fs = new MockFs();
    const NOW = Date.now();
    fs.addFile(path.join(ROOT, 'old.txt'), 100, NOW - 60 * 24 * 3600 * 1000); // 60 days ago
    fs.addFile(path.join(ROOT, 'fresh.txt'), 100, NOW - 3600 * 1000); // 1 hour ago
    const res = await search(
      { rootDir: ROOT, query: '', minModified: NOW - 7 * 24 * 3600 * 1000, limit: 100 },
      { fs }
    );
    expect(res.data!.matches.map((m) => m.name)).toEqual(['fresh.txt']);
  });
});
