import { execFile } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import type {
  ShareDestination,
  ShareDiscoverResponse,
  ShareExecutionResult
} from '../shared/shareTypes';
import type { OperationResult } from '../shared/types';
import * as fileOps from './fileOps';
import * as drivesApi from './drives';
import * as winIntegration from './winIntegration';
import { discoverShareTargets } from './shareTargets';
import { openWindowsShareSheet } from './nativeShareSheet';

// ---------------------------------------------------------------------------
// Unified Share / Send To service (main process only).
//
// ONE registry of REAL destinations composed from providers:
//   - Windows SendTo folder (.lnk entries — the real SendTo ecosystem)
//   - user shell folders (Desktop, Documents, Downloads, Music, Pictures,
//     Videos — resolved from real Windows known-folder ids)
//   - available drives
//   - registered UWP share targets (parsed from real package manifests)
//   - the native Windows Share Sheet
//
// Every destination is discovered, never hardcoded. The UI/agent send only a
// destination id + the selected real paths; the main process decides and
// executes the correct native operation and validates everything.
// ---------------------------------------------------------------------------

const DISCOVER_CACHE_TTL_MS = 10_000;

let cache: { at: number; response: ShareDiscoverResponse } | null = null;

// ---------------------------------------------------------------------------
// Shell folders: resolved from the real user profile (OneDrive-aware).
// ---------------------------------------------------------------------------

const SHELL_FOLDER_SCRIPT = [
  '[System.Threading.Thread]::CurrentThread.CurrentCulture = [System.Globalization.CultureInfo]::InvariantCulture;',
  '$known = @{};',
  "$known['Desktop'] = [Environment]::GetFolderPath('Desktop');",
  "$known['Documents'] = [Environment]::GetFolderPath('MyDocuments');",
  "$known['Music'] = [Environment]::GetFolderPath('MyMusic');",
  "$known['Pictures'] = [Environment]::GetFolderPath('MyPictures');",
  "$known['Videos'] = [Environment]::GetFolderPath('MyVideos');",
  "try { $dl = (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Shell Folders' -Name '{374DE290-123F-4565-9164-39C4925E467B}' -ErrorAction Stop).'{374DE290-123F-4565-9164-39C4925E467B}'; $known['Downloads'] = $dl } catch {}",
  '$out = @();',
  'foreach ($k in $known.Keys) { $out += [PSCustomObject]@{ Name = $k; Path = [string]$known[$k] } };',
  '$out | ConvertTo-Json -Compress'
].join(' ');

function runPowerShell(script: string, timeoutMs: number): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve({ code: 1, stdout: '', stderr: 'Not supported on this platform.' });
      return;
    }
    // -EncodedCommand (Base64 UTF-16) so embedded quotes can never be mangled.
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { windowsHide: true, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        const code = err && typeof (err as { code?: unknown }).code === 'number' ? ((err as { code: number }).code) : err ? 1 : 0;
        resolve({ code, stdout: String(stdout), stderr: String(stderr) });
      }
    );
  });
}

async function discoverShellFolders(): Promise<{ name: string; path: string }[]> {
  const res = await runPowerShell(SHELL_FOLDER_SCRIPT, 8000);
  if (res.code !== 0) return [];
  const out = res.stdout.trim();
  if (!out) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(out);
  } catch {
    return [];
  }
  const arr = Array.isArray(parsed) ? parsed : [];
  const folders: { name: string; path: string }[] = [];
  for (const x of arr) {
    if (typeof x !== 'object' || x === null) continue;
    const name = String((x as Record<string, unknown>).Name ?? '');
    const p = String((x as Record<string, unknown>).Path ?? '');
    if (!name || !p) continue;
    try {
      if ((await fsp.stat(p)).isDirectory()) folders.push({ name, path: p });
    } catch {
      // folder does not exist (eg redirected/unset) — skip, it is not real
    }
  }
  return folders;
}

// ---------------------------------------------------------------------------
// Destination construction
// ---------------------------------------------------------------------------

function sendToDestinations(): Promise<ShareDestination[]> {
  return winIntegration.listSendToDestinations().then((res) => {
    if (!res.ok || !res.data) return [];
    return res.data.map((d, i) => ({
      id: `sendto:${slugify(d.name)}`,
      displayName: d.name,
      category: 'windows' as const,
      type: 'send_to' as const,
      source: 'sendto_folder' as const,
      lnkPath: d.lnkPath,
      availability: 'available' as const,
      supportsFiles: true,
      supportsFolders: true,
      supportsMultiple: true,
      index: i
    }));
  });
}

function shellFolderDestinations(folders: { name: string; path: string }[]): ShareDestination[] {
  return folders.map((f, i) => ({
    id: `folder:${slugify(f.name)}`,
    displayName: f.name,
    category: 'windows' as const,
    type: 'folder_destination' as const,
    source: 'user_shell_folder' as const,
    folderPath: f.path,
    targetPath: f.path,
    availability: 'available' as const,
    supportsFiles: true,
    supportsFolders: true,
    supportsMultiple: true,
    index: 1000 + i
  }));
}

async function driveDestinations(): Promise<ShareDestination[]> {
  const drives = await drivesApi.getDrives();
  return drives
    .filter((d) => d.available && d.path)
    .map((d, i) => ({
      id: `drive:${d.letter.toLowerCase()}`,
      displayName: `${d.label} (drive)`,
      category: 'windows' as const,
      type: 'folder_destination' as const,
      source: 'drive' as const,
      folderPath: d.path,
      targetPath: d.path,
      availability: 'available' as const,
      supportsFiles: true,
      supportsFolders: true,
      supportsMultiple: true,
      index: 2000 + i
    }));
}

async function shareTargetDestinations(): Promise<ShareDestination[]> {
  const targets = await discoverShareTargets();
  const out: ShareDestination[] = [];
  for (const t of targets) {
    if (/ShellExperienceHost/i.test(t.name)) continue;
    // Real capability from the manifest: can this target receive filesystem
    // items at all? StorageItems = files/folders; Bitmap = images only.
    // Targets that only declare Text/Html/Uri cannot receive our files —
    // hiding them is the honest "Windows cannot use it" case, never a guess.
    const formats = t.dataFormats.join(' ').toLowerCase();
    const supportsFiles = /storageitems|bitmap/.test(formats);
    if (!supportsFiles) continue;
    const supportsFolders = /storageitems/.test(formats);
    const displayName = (t.displayName || t.name).replace(/^Microsoft\./, '');
    out.push({
      id: `share:${slugify(t.packageFamily || t.name)}`,
      displayName,
      category: 'application' as const,
      type: 'share_target' as const,
      source: 'share_contract' as const,
      packageFamily: t.packageFamily,
      availability: 'available' as const,
      supportsFiles,
      supportsFolders,
      supportsMultiple: true,
      hint: 'via Windows Share Sheet',
      index: 3000 + out.length
    });
  }
  return out;
}

function shareSheetDestination(): ShareDestination {
  return {
    id: 'share_sheet',
    displayName: 'Open Windows Share Sheet',
    category: 'share_sheet' as const,
    type: 'native_share_sheet' as const,
    source: 'share_sheet' as const,
    availability: 'available' as const,
    supportsFiles: true,
    supportsFolders: true,
    supportsMultiple: true,
    hint: 'Windows decides the available targets',
    index: 9999
  };
}

function slugify(s: string): string {
  return s.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'item';
}

// ---------------------------------------------------------------------------
// Dedup + ordering
// ---------------------------------------------------------------------------

/**
 * Merge entries that clearly represent the same destination discovered through
 * different mechanisms (eg a "Documents" SendTo .lnk AND the real Documents
 * shell folder). Keeps the strongest capability; never merges genuinely
 * different operations.
 */
export function dedupe(destinations: ShareDestination[]): ShareDestination[] {
  const byKey = new Map<string, ShareDestination>();
  const priority: Record<string, number> = {
    folder_destination: 3,
    send_to: 2,
    share_target: 1,
    native_share_sheet: 0
  };
  for (const d of destinations) {
    // Key on OPERATION FAMILY + name: a folder-like "Documents" and an
    // app-like share target "Documents" are different operations and both stay.
    const family = d.type === 'folder_destination' || d.type === 'send_to' ? 'folder' : 'app';
    const key = `${family}:${d.displayName.trim().toLowerCase()}`;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, d);
      continue;
    }
    if ((priority[d.type] ?? 0) > (priority[existing.type] ?? 0)) {
      byKey.set(key, d);
    }
  }
  return [...byKey.values()];
}

export function orderDestinations(destinations: ShareDestination[]): ShareDestination[] {
  const categoryOrder: Record<string, number> = { windows: 0, application: 1, share_sheet: 2 };
  return [...destinations].sort((a, b) => {
    const ca = categoryOrder[a.category] ?? 9;
    const cb = categoryOrder[b.category] ?? 9;
    if (ca !== cb) return ca - cb;
    const ia = a.index ?? 0;
    const ib = b.index ?? 0;
    if (ia !== ib) return ia - ib;
    return a.displayName.localeCompare(b.displayName);
  });
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export async function discoverDestinations(force = false): Promise<OperationResult<ShareDiscoverResponse>> {
  if (!force && cache && Date.now() - cache.at < DISCOVER_CACHE_TTL_MS) {
    return { ok: true, data: cache.response };
  }
  const warnings: string[] = [];
  const [sendTo, folders, drives, shareTargets] = await Promise.all([
    sendToDestinations().catch(() => [] as ShareDestination[]),
    discoverShellFolders().catch(() => []),
    driveDestinations().catch(() => [] as ShareDestination[]),
    shareTargetDestinations().catch(() => [] as ShareDestination[])
  ]);
  if (process.platform !== 'win32') warnings.push('Share/Send To is only available on Windows.');
  const all = dedupe(orderDestinations([...sendTo, ...shellFolderDestinations(folders), ...drives, ...shareTargets, shareSheetDestination()]));
  const response: ShareDiscoverResponse = {
    destinations: all,
    fresh: true,
    warnings,
    timestamp: Date.now()
  };
  cache = { at: Date.now(), response };
  return { ok: true, data: response };
}

export async function executeDestination(
  destinationId: string,
  paths: string[]
): Promise<OperationResult<ShareExecutionResult>> {
  // Resolve the destination from the registry — never from renderer payloads.
  const disc = await discoverDestinations(false);
  const destinations = disc.ok && disc.data ? disc.data.destinations : [];
  const dest = destinations.find((d) => d.id === destinationId);
  if (!dest) {
    return { ok: false, error: 'Destination is unavailable (it may have been removed from Windows).' };
  }

  // Only real, existing absolute paths are accepted.
  if (!Array.isArray(paths) || paths.length === 0 || paths.some((p) => typeof p !== 'string' || !/^[a-z]:[\\/]|^\\\\/i.test(p))) {
    return { ok: false, error: 'Invalid selection paths.' };
  }
  const existing: string[] = [];
  for (const p of paths) {
    try {
      await fsp.stat(p);
      existing.push(p);
    } catch {
      // drop missing items
    }
  }
  if (existing.length === 0) {
    return { ok: false, error: 'The selected item(s) no longer exist.' };
  }

  switch (dest.type) {
    case 'send_to': {
      if (!dest.lnkPath) return { ok: false, error: 'Destination has no executable shortcut.' };
      const res = await winIntegration.sendToItems(existing, dest.lnkPath);
      return res.ok
        ? { ok: true, data: { ok: true, executed: `Sent ${existing.length} item(s) to ${dest.displayName}` } }
        : { ok: false, error: res.error ?? 'Windows could not execute this destination.' };
    }
    case 'folder_destination': {
      if (!dest.folderPath) return { ok: false, error: 'Destination folder is unavailable.' };
      const res = await fileOps.copyEntries(existing, dest.folderPath, 'keep-both');
      return res.ok
        ? { ok: true, data: { ok: true, executed: `Copied ${existing.length} item(s) to ${dest.displayName}` } }
        : { ok: false, error: res.error ?? 'Could not copy to the destination folder.' };
    }
    case 'share_target':
    case 'native_share_sheet': {
      const res = await openWindowsShareSheet(existing);
      return res.ok
        ? { ok: true, data: { ok: true, executed: 'Opened the Windows Share Sheet.' } }
        : { ok: false, error: res.error ?? 'Windows Share Sheet could not be initialized.' };
    }
    default:
      return { ok: false, error: 'This destination type is not executable.' };
  }
}

// ---------------------------------------------------------------------------
// Agent resolution: "Send this to WhatsApp" → match the REAL registry.
// ---------------------------------------------------------------------------

/**
 * Resolve a natural-language destination query against the discovered registry
 * and execute it. Honest outcomes only:
 *  - unique match      → execute
 *  - no match          → truthful "not available" message
 *  - several matches   → ambiguous, lists the real candidates
 */
function normalizeQuery(q: string): string {
  return q.trim().toLowerCase().replace(/(?:^|\s)(?:the|my|your|a|an)(?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Pure destination matching used by the agent (unit-testable):
 *  - exact display-name match wins
 *  - otherwise any real display name containing the query (or vice versa)
 * Returns the exact match (if unique) and all candidates so callers can
 * distinguish unique / ambiguous / no-match honestly.
 */
export function matchDestination(
  destinationQuery: string,
  destinations: ShareDestination[]
): { exact: ShareDestination | null; candidates: ShareDestination[] } {
  const q = normalizeQuery(destinationQuery);
  if (!q) return { exact: null, candidates: [] };
  const exact = destinations.filter((d) => normalizeQuery(d.displayName) === q);
  const candidates = destinations.filter(
    (d) => d.displayName.toLowerCase().includes(q) || q.includes(d.displayName.toLowerCase())
  );
  if (exact.length === 1) {
    return { exact: exact[0], candidates };
  }
  return { exact: null, candidates };
}

/**
 * Resolve a natural-language destination query against the discovered registry
 * and execute it. Honest outcomes only:
 *  - unique match      → execute
 *  - no match          → truthful "not available" message
 *  - several matches   → ambiguous, lists the real candidates
 */
export async function resolveAndExecuteDestination(
  destinationQuery: string,
  paths: string[]
): Promise<OperationResult<ShareExecutionResult>> {
  const disc = await discoverDestinations(false);
  if (!disc.ok || !disc.data) return { ok: false, error: 'Could not discover destinations.' };
  const destinations = disc.data.destinations;

  const { exact, candidates } = matchDestination(destinationQuery, destinations);
  if (exact) return executeDestination(exact.id, paths);
  if (candidates.length === 0) {
    return {
      ok: false,
      error: `"${destinationQuery}" is not available as a Windows share destination on this PC.`
    };
  }
  if (candidates.length === 1) return executeDestination(candidates[0].id, paths);

  const names = candidates.slice(0, 5).map((d) => d.displayName).join(', ');
  return {
    ok: false,
    error: `"${destinationQuery}" is ambiguous — did you mean one of: ${names}?`
  };
}
