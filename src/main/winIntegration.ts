import { execFile, spawn } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import * as path from 'node:path';

// ---------------------------------------------------------------------------
// Real Windows integration (main process only).
//
// AFM-X relies on the operating system for Open With, shortcuts, attributes
// and hidden-file detection. node:fs does not expose those Windows concepts,
// so they come from short-lived, time-boxed child processes (rundll32 for the
// Open-With dialog, WScript.Shell for .lnk creation, PowerShell for attribute
// and ACL reading). Every failure degrades to an honest null / error — no
// fabricated metadata, no hardcoded app names.
// ---------------------------------------------------------------------------

function run(cmd: string, args: string[], timeoutMs: number): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(
      cmd,
      args,
      { windowsHide: true, timeout: timeoutMs, maxBuffer: 1024 * 1024, shell: false },
      (err, stdout, stderr) => {
        const code = err && typeof (err as { code?: unknown }).code === 'number' ? ((err as { code: number }).code) : err ? 1 : 0;
        resolve({ code, stdout: String(stdout), stderr: String(stderr) });
      }
    );
  });
}

function runPowerShell(script: string, timeoutMs = 6000): Promise<{ code: number; stdout: string; stderr: string }> {
  if (process.platform !== 'win32') {
    return Promise.resolve({ code: 1, stdout: '', stderr: 'Not supported on this platform.' });
  }
  return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], timeoutMs);
}

/**
 * Open the Windows "Open with" application chooser for a file. Real OS dialog;
 * never a hardcoded application list.
 *
 * rundll32's OpenAs_RunDLL is spawned detached (fire-and-forget): rundll32's
 * own exit code is unreliable when spawned directly from Node, and the dialog
 * appears asynchronously anyway. Using spawn with an args array (no cmd /c,
 * no shell) means Windows paths containing `&`, `|`, `^`, `%` or spaces are
 * passed to CreateProcess verbatim and can never be interpreted as commands.
 */
export async function openWithDialog(p: string): Promise<{ ok: boolean; error?: string }> {
  if (process.platform !== 'win32') {
    return { ok: false, error: 'Open With is only supported on Windows.' };
  }
  try {
    const st = await fsp.stat(p);
    if (st.isDirectory()) return { ok: false, error: 'Open With applies to files, not folders.' };
  } catch {
    return { ok: false, error: 'Path does not exist.' };
  }
  try {
    const child = spawn('rundll32.exe', ['shell32.dll,OpenAs_RunDLL', p], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      shell: false
    });
    // spawn errors (e.g. rundll32 unavailable) arrive on the async 'error'
    // event — without a listener an unhandled 'error' would crash the main
    // process. The dialog failing is a silent, recoverable outcome.
    child.on('error', () => undefined);
    child.unref();
    return { ok: true };
  } catch {
    return { ok: false, error: 'Windows could not open the Open With dialog.' };
  }
}

/** Validate a shortcut name. */
export function validateShortcut(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return 'Shortcut name cannot be empty.';
  if (trimmed.length > 240) return 'Shortcut name is too long.';
  if (/[<>:"/\\|?*\u0001-\u001f]/.test(trimmed.replace(/\.lnk$/i, ''))) {
    return 'Shortcut name contains invalid characters.';
  }
  return null;
}

/**
 * Create a real Windows shortcut (.lnk) via WScript.Shell. The destination is
 * validated and the target must exist.
 */
export async function createShortcut(
  targetPath: string,
  destDir: string,
  name: string
): Promise<{ ok: boolean; error?: string; created?: string }> {
  if (process.platform !== 'win32') {
    return { ok: false, error: 'Shortcut creation is only supported on Windows.' };
  }
  const invalid = validateShortcut(name);
  if (invalid) return { ok: false, error: invalid };
  try {
    const targetStat = await fsp.stat(targetPath);
    void targetStat;
  } catch {
    return { ok: false, error: 'The target file or folder does not exist.' };
  }
  let dirStat;
  try {
    dirStat = await fsp.stat(destDir);
  } catch {
    return { ok: false, error: 'The destination folder does not exist.' };
  }
  if (!dirStat.isDirectory()) return { ok: false, error: 'Destination is not a folder.' };

  const lnkName = name.trim().toLowerCase().endsWith('.lnk') ? name.trim() : `${name.trim()}.lnk`;
  const lnkPath = path.join(destDir, lnkName);
  const script = [
    '$ws = New-Object -ComObject WScript.Shell;',
    `$s = $ws.CreateShortcut('${shellEscape(lnkPath)}');`,
    `$s.TargetPath = '${shellEscape(targetPath)}';`,
    `$s.WorkingDirectory = '${shellEscape(path.dirname(targetPath))}';`,
    '$s.Save();',
    'Write-Output "OK"'
  ].join(' ');
  const res = await runPowerShell(script, 8000);
  if (res.code !== 0 || !res.stdout.includes('OK')) {
    return { ok: false, error: 'Windows could not create the shortcut.' };
  }
  return { ok: true, created: lnkPath };
}

/**
 * Read real Windows file attributes (ReadOnly/Hidden/System/Archive/…) and the
 * owner via PowerShell. Returns nulls when the information is unavailable.
 */
export async function readFileMetadata(p: string): Promise<{
  attributes: string[];
  owner: string | null;
} | null> {
  const script = [
    `$item = Get-Item -LiteralPath '${shellEscape(p)}' -Force -ErrorAction Stop;`,
    'try { $owner = (Get-Acl -LiteralPath $item.FullName -ErrorAction Stop).Owner } catch { $owner = $null };',
    'if ($owner) { \"$($item.Attributes.ToString())|$owner\" } else { $item.Attributes.ToString() }'
  ].join(' ');
  const res = await runPowerShell(script, 8000);
  if (res.code !== 0 || !res.stdout.trim()) return null;
  const line = res.stdout.trim().split(/\r?\n/)[0];
  const [attrsPart, ownerPart] = line.split('|');
  const attributes = (attrsPart ?? '')
    .split(',')
    .map((a) => a.trim())
    .filter((a) => a.length > 0 && a !== '0');
  return { attributes, owner: ownerPart && ownerPart.trim() ? ownerPart.trim() : null };
}

const hiddenCache = new Map<string, { at: number; names: string[] }>();
const HIDDEN_CACHE_TTL_MS = 5000;
const HIDDEN_CACHE_MAX_ENTRIES = 512;

/**
 * Names of hidden entries in a directory (real hidden-attribute detection via
 * PowerShell). Cached briefly per directory with a hard size cap so a long
 * session visiting many directories cannot grow the map without bound. When
 * the OS information cannot be obtained, returns null so callers can fall back
 * to listing everything rather than wrongly hiding files.
 */
export async function hiddenNamesIn(dir: string): Promise<string[] | null> {
  if (process.platform !== 'win32') return null;
  const key = dir.toLowerCase();
  const cached = hiddenCache.get(key);
  if (cached && Date.now() - cached.at < HIDDEN_CACHE_TTL_MS) return cached.names;
  const script = `Get-ChildItem -LiteralPath '${shellEscape(dir)}' -Force -Attributes Hidden -Name -ErrorAction Stop`;
  const res = await runPowerShell(script, 6000);
  if (res.code !== 0) return null;
  const names = res.stdout
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  // Cap the cache: drop stale entries, then the oldest remaining ones.
  if (hiddenCache.size >= HIDDEN_CACHE_MAX_ENTRIES) {
    for (const [k, v] of hiddenCache) {
      if (Date.now() - v.at > HIDDEN_CACHE_TTL_MS) hiddenCache.delete(k);
    }
    let overflow = hiddenCache.size - HIDDEN_CACHE_MAX_ENTRIES + 1;
    for (const k of hiddenCache.keys()) {
      if (overflow <= 0) break;
      hiddenCache.delete(k);
      overflow -= 1;
    }
  }
  hiddenCache.set(key, { at: Date.now(), names });
  return names;
}

/** Escape a single-quoted PowerShell string literal. */
function shellEscape(s: string): string {
  return s.replace(/'/g, "''");
}

// ---------------------------------------------------------------------------
// Send To — real Windows destinations only.
// The SendTo folder ("%APPDATA%\Microsoft\Windows\SendTo") holds the actual
// .lnk shortcuts Explorer's Send To menu uses. We enumerate that folder and
// launch the shortcut's real target with the selected file as an argument —
// the same mechanism Explorer uses. Nothing is hardcoded; an absent or empty
// folder means Send To is unavailable, and that is reported honestly.
// ---------------------------------------------------------------------------

export interface SendToDestination {
  /** Display name without the .lnk extension. */
  name: string;
  /** Absolute path of the .lnk inside the SendTo folder. */
  lnkPath: string;
}

function sendToFolder(): string | null {
  if (process.platform !== 'win32') return null;
  const appData = process.env.APPDATA;
  if (!appData) return null;
  return path.join(appData, 'Microsoft', 'Windows', 'SendTo');
}

/** Pure parser for the .lnk listing (unit-testable without Windows). */
export function parseSendToListing(lines: string, baseDir: string): SendToDestination[] {
  const out: SendToDestination[] = [];
  for (const raw of lines.split(/\r?\n/)) {
    const name = raw.trim();
    if (!name) continue;
    // Only real .lnk entries from the SendTo folder are acceptable.
    if (!/\.lnk$/i.test(name)) continue;
    const display = name.slice(0, -4).trim();
    if (!display) continue;
    out.push({ name: display, lnkPath: path.join(baseDir, name) });
  }
  return out;
}

/** List the real Send To destinations (shortcuts in the user's SendTo folder). */
export async function listSendToDestinations(): Promise<{
  ok: boolean;
  error?: string;
  data?: SendToDestination[];
}> {
  const folder = sendToFolder();
  if (!folder) {
    return { ok: false, error: 'Send To is only available on Windows.' };
  }
  try {
    const names = await fsp.readdir(folder);
    const lines = names.filter((n) => /\.lnk$/i.test(n)).join('\n');
    return { ok: true, data: parseSendToListing(lines, folder) };
  } catch {
    return { ok: true, data: [] }; // folder missing → Send To unavailable, not an error
  }
}

/**
 * Send `paths` (files AND/OR folders — Explorer's Send To accepts both) to the
 * destination shortcut `lnkPath` by launching the shortcut's real target with
 * every item as an argument. The .lnk must live in the user's SendTo folder
 * (validated) and every item must exist. This is the same mechanism Explorer
 * uses: the target process receives the selected items, exactly once.
 */
export async function sendToItems(
  paths: string[],
  lnkPath: string
): Promise<{ ok: boolean; error?: string }> {
  const folder = sendToFolder();
  if (!folder) return { ok: false, error: 'Send To is only available on Windows.' };
  const rel = path.relative(folder, lnkPath);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    return { ok: false, error: 'Invalid Send To destination.' };
  }
  if (!Array.isArray(paths) || paths.length === 0) {
    return { ok: false, error: 'Nothing to send.' };
  }
  for (const p of paths) {
    try {
      await fsp.stat(p);
    } catch {
      return { ok: false, error: 'One or more selected items do not exist.' };
    }
  }
  // Each path is wrapped in literal quotes with PowerShell's backtick escape
  // (\" is NOT an escape in PowerShell) so paths with spaces stay one argument
  // for the target process.
  const quoted = paths.map((p) => "`\"" + shellEscape(p) + "`\"").join(',');
  const script = [
    `$lnk = '${shellEscape(lnkPath)}';`,
    `$files = @(${quoted});`,
    '$ws = New-Object -ComObject WScript.Shell;',
    '$s = $ws.CreateShortcut($lnk);',
    'if (-not $s.TargetPath) { Write-Output "NO_TARGET"; exit 2 };',
    '$args = @();',
    'foreach ($f in $files) { $args += "`"$f`"" };',
    'if ($s.Arguments) { $args += $s.Arguments };',
    'if ($s.WorkingDirectory -and (Test-Path -LiteralPath $s.WorkingDirectory)) {',
    '  Start-Process -FilePath $s.TargetPath -ArgumentList $args -WorkingDirectory $s.WorkingDirectory;',
    '} else {',
    '  Start-Process -FilePath $s.TargetPath -ArgumentList $args;',
    '};',
    'Write-Output "OK"'
  ].join(' ');
  const res = await runPowerShell(script, 12000);
  if (res.code !== 0 || !res.stdout.includes('OK')) {
    return { ok: false, error: 'Windows could not launch the Send To destination.' };
  }
  return { ok: true };
}

/** Single-item convenience wrapper (kept for existing callers/tests). */
export async function sendToFile(
  filePath: string,
  lnkPath: string
): Promise<{ ok: boolean; error?: string }> {
  return sendToItems([filePath], lnkPath);
}

// ---------------------------------------------------------------------------
// Network locations (P3).
// Real discovery of network computers/shares via the Windows Shell Network
// namespace (Namespace(0x12)). When nothing is available — or PowerShell is
// unavailable — an empty list is returned so the UI can show an honest empty
// state. Local filesystem functionality never depends on this.
// ---------------------------------------------------------------------------

export interface NetworkLocation {
  name: string;
  /** UNC path when the OS reports one (\\COMPUTER or \\COMPUTER\share). */
  path: string;
}

/** Pure parser for the network JSON listing (unit-testable). */
export function parseNetworkListing(text: string): NetworkLocation[] {
  if (!text.trim()) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  const arr = Array.isArray(parsed) ? parsed : [];
  return arr
    .filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null)
    .map((x) => ({
      name: String(x.Name ?? ''),
      path: String(x.Path ?? '')
    }))
    .filter((x) => x.name.length > 0);
}

/** Discover real network computers / shares (empty when none available). */
export async function discoverNetworkLocations(): Promise<NetworkLocation[]> {
  if (process.platform !== 'win32') return [];
  const script = [
    '[System.Threading.Thread]::CurrentThread.CurrentCulture = [System.Globalization.CultureInfo]::InvariantCulture;',
    '$shell = New-Object -ComObject Shell.Application;',
    '$net = $shell.Namespace(0x12);',
    'if ($null -eq $net) { exit 0 };',
    '$out = @();',
    'foreach ($item in @($net.Items())) {',
    '  $out += [PSCustomObject]@{ Name = [string]$item.Name; Path = [string]$item.Path };',
    '}',
    'if ($out.Count -eq 0) { exit 0 };',
    '$out | ConvertTo-Json -Compress'
  ].join(' ');
  const res = await runPowerShell(script, 8000);
  if (res.code !== 0 || !res.stdout.trim()) return [];
  return parseNetworkListing(res.stdout);
}
