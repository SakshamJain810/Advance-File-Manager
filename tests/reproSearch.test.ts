import { describe, expect, it } from 'vitest';
import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { search } from '../src/main/search';
import { discoverOneDriveRoots } from '../src/main/oneDrive';

// ---------------------------------------------------------------------------
// Regression: directory descent from a drive root.
//
// Live repro: search C:\Users for Pass_Mgmr.txt works, but searching from the
// drive root (C:\) found nothing because the legacy junction alias
// "C:\Documents and Settings" (realpath → C:\Users, readdir → EPERM) is walked
// BEFORE "C:\Users" and pre-marks C:\Users as walked in the realpath-keyed
// visited set. When the real C:\Users is reached the visited-set check kills
// the descent, so the entire user profile is silently skipped.
// ---------------------------------------------------------------------------

describe('repro — directory descent from drive root', () => {
  // Live-machine check (walks the whole profile + ProgramData via the All
  // Users junction, so it is opt-in). Run with: AFMX_LIVE_SEARCH=1 npx vitest
  // run -t "direct search"
  it('finds Pass_Mgmr.txt under C:\\Users (direct search)', async () => {
    if (process.env.AFMX_LIVE_SEARCH !== '1' && process.env.AFMX_RUN_FULL_PC_SEARCH !== '1') {
      console.log('skipped: set AFMX_LIVE_SEARCH=1 to run the live C:\\Users walk');
      return;
    }
    const t0 = Date.now();
    const res = await search({
      rootDir: 'C:\\Users',
      query: 'Pass_Mgmr.txt',
      includeFiles: true,
      limit: 2000,
      maxDepth: 64,
      visitBudget: 2000000
    });
    const dt = ((Date.now() - t0) / 1000).toFixed(1);
    console.log(`RESULT ok: ${res.ok} total: ${res.data?.totalFound} truncated: ${res.data?.truncated} seconds: ${dt}`);
    const matches = res.data?.matches ?? [];
    const hit = matches.find((m) => m.path.toLowerCase().endsWith('pass_mgmr.txt'));
    console.log('direct matches:', matches.map((m) => m.path));
    expect(hit).toBeDefined();
    expect(hit!.path).toContain('GOOGLE');
  }, 600000);

  it('descends through a legacy junction alias that would poison the visited set', async () => {
    const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'afmx-search-'));
    try {
      // Synthetic tree: tmp/Users/bob/OneDrive/Documents/GOOGLE/Pass_Mgmr.txt
      const targetDir = path.join(tmp, 'Users', 'bob', 'OneDrive', 'Documents', 'GOOGLE');
      await fsp.mkdir(targetDir, { recursive: true });
      await fsp.writeFile(path.join(targetDir, 'Pass_Mgmr.txt'), 'secret');

      // The poison: a junction alias "Documents and Settings" → Users. On a
      // real drive it resolves to C:\Users and readdir throws EPERM, but its
      // realpath is added to the visited set BEFORE the real Users is reached.
      const alias = path.join(tmp, 'Documents and Settings');
      const linkType = process.platform === 'win32' ? 'junction' : 'dir';
      try {
        await fsp.symlink(path.join(tmp, 'Users'), alias, linkType);
      } catch (e) {
        // No symlink/junction privilege (CI sandboxes) — nothing to assert.
        console.warn('skipping: cannot create junction/symlink:', (e as Error).message);
        return;
      }

      const res = await search({
        rootDir: tmp,
        query: 'Pass_Mgmr.txt',
        includeFiles: true,
        limit: 2000,
        maxDepth: 64,
        visitBudget: 2000000
      });
      expect(res.ok).toBe(true);
      const matches = res.data?.matches ?? [];
      console.log('alias-test matches:', matches.map((m) => m.path));
      const hit = matches.find((m) => m.path.toLowerCase().endsWith('pass_mgmr.txt'));
      expect(hit).toBeDefined();
      // The hit must come from the REAL path — never through the alias, which
      // would mean the canonical Users dir was poisoned out of the walk.
      expect(hit!.path.toLowerCase()).not.toContain('documents and settings');
      expect(hit!.path.toLowerCase()).toContain(`${path.sep}users${path.sep}bob`);
    } finally {
      await fsp.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  }, 60000);

  // Real-machine smoke test (opt-in): the real OneDrive root(s) of the current
  // user are DISCOVERED (never hardcoded) and searched directly for the file.
  // Run with: AFMX_LIVE_SEARCH=1 npx vitest run -t "OneDrive"
  it('discovers the real OneDrive root and finds Pass_Mgmr.txt inside it', async () => {
    if (process.env.AFMX_LIVE_SEARCH !== '1') {
      console.log('skipped: set AFMX_LIVE_SEARCH=1 to run the live OneDrive walk');
      return;
    }
    const roots = await discoverOneDriveRoots();
    console.log('OneDrive roots:', roots.map((r) => `${r.name} -> ${r.path}`));
    expect(roots.length).toBeGreaterThan(0);
    let found = false;
    for (const root of roots) {
      const t0 = Date.now();
      const res = await search({
        rootDir: root.path,
        query: 'Pass_Mgmr.txt',
        includeFiles: true,
        limit: 2000,
        maxDepth: 64,
        visitBudget: 2000000
      });
      const dt = ((Date.now() - t0) / 1000).toFixed(1);
      console.log(`OneDrive[${root.path}] ok: ${res.ok} total: ${res.data?.totalFound} complete: ${res.data?.complete} truncated: ${res.data?.truncated} seconds: ${dt}`);
      const hit = res.data?.matches.find((m) => m.path.toLowerCase().endsWith('pass_mgmr.txt'));
      if (hit) {
        found = true;
        console.log('OneDrive hit:', hit.path);
      }
    }
    expect(found).toBe(true);
  }, 600000);

  // Full drive-root verification, opt-in because it walks most of C:\ (a few
  // minutes). Run with: AFMX_RUN_FULL_PC_SEARCH=1 npx vitest run -t "full PC"
  it('finds Pass_Mgmr.txt from the drive root ("find Pass_Mgmr.txt in my PC")', async () => {
    if (process.env.AFMX_RUN_FULL_PC_SEARCH !== '1') {
      console.log('skipped: set AFMX_RUN_FULL_PC_SEARCH=1 to run the full C:\\ walk');
      return;
    }
    const t0 = Date.now();
    const res = await search({
      rootDir: 'C:\\',
      query: 'Pass_Mgmr.txt',
      includeFiles: true,
      limit: 2000,
      maxDepth: 64,
      visitBudget: 2000000
    });
    const dt = ((Date.now() - t0) / 1000).toFixed(1);
    console.log(`RESULT ok: ${res.ok} total: ${res.data?.totalFound} truncated: ${res.data?.truncated} seconds: ${dt}`);
    const matches = res.data?.matches ?? [];
    for (const m of matches) console.log(' ', m.path);
    expect(res.ok).toBe(true);
    const hit = matches.find((m) => m.path.toLowerCase().endsWith('pass_mgmr.txt'));
    expect(hit).toBeDefined();
    expect(hit!.path).toBe('C:\\Users\\saksh\\OneDrive\\Documents\\GOOGLE\\Pass_Mgmr.txt');
  }, 600000);
});
