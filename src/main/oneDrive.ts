import { execFile } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import * as path from 'node:path';

// ---------------------------------------------------------------------------
// OneDrive root discovery (main process only).
//
// The real OneDrive location(s) of the CURRENT Windows user are read from:
//   1. The OneDrive client's registry accounts
//      (HKCU\Software\Microsoft\OneDrive\Accounts\<guid>\UserFolder, with
//      DisplayName/AccountType for personal vs work-or-school roots).
//   2. The environment variables the OneDrive client sets for the signed-in
//      user (%OneDrive% personal, %OneDriveCommercial% business) as a fallback.
//
// Every candidate is validated against the real filesystem (must exist and be
// a directory) before it is returned. Nothing is hardcoded — in particular
// there is NO "C:\Users\<username>\OneDrive" fallback: if no real OneDrive
// root is configured, the result is an empty list and the UI shows nothing.
// ---------------------------------------------------------------------------

export interface OneDriveRoot {
  /** Display name (eg "OneDrive", "OneDrive – Organization", or a real account name). */
  name: string;
  /** Absolute filesystem path of the OneDrive root (real, existing). */
  path: string;
}

const ONE_DRIVE_SCRIPT = [
  '[System.Threading.Thread]::CurrentThread.CurrentCulture = [System.Globalization.CultureInfo]::InvariantCulture;',
  '$out = @();',
  // 1) Registry accounts — the canonical source (personal + work/school).
  "try { $accts = Get-ChildItem 'HKCU:\\Software\\Microsoft\\OneDrive\\Accounts' -ErrorAction Stop } catch { $accts = @() };",
  'foreach ($acct in $accts) {',
  "  $p = Get-ItemProperty $acct.PSPath -ErrorAction SilentlyContinue;",
  '  if ($p -and $p.UserFolder -and (Test-Path -LiteralPath $p.UserFolder)) {',
  '    $type = 0; if ($null -ne $p.AccountType) { $type = [int]$p.AccountType };',
  '    $disp = [string]$p.DisplayName;',
  '    if (-not $disp) { $disp = [string]$p.UserEmail };',
  '    $out += [PSCustomObject]@{ Name = $disp; Path = [string]$p.UserFolder; AccountType = $type };',
  '  }',
  '};',
  // 2) Env-var fallback (the OneDrive client sets these for the signed-in user).
  "if ($out.Count -eq 0) {",
  "  $envPaths = @();",
  "  $envOne = [Environment]::GetEnvironmentVariable('OneDrive');",
  "  $envBiz = [Environment]::GetEnvironmentVariable('OneDriveCommercial');",
  "  if ($envOne) { $envPaths += [PSCustomObject]@{ Name = 'OneDrive'; Path = $envOne; AccountType = 0 } };",
  "  if ($envBiz) { $envPaths += [PSCustomObject]@{ Name = 'OneDrive'; Path = $envBiz; AccountType = 1 } };",
  '  foreach ($e in $envPaths) {',
  '    if ($e.Path -and (Test-Path -LiteralPath $e.Path)) {',
  '      $out += [PSCustomObject]@{ Name = $e.Name; Path = [string]$e.Path; AccountType = $e.AccountType };',
  '    }',
  '  }',
  '};',
  'if ($out.Count -eq 0) { exit 0 };',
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

function isAbsoluteWinPath(p: string): boolean {
  return /^[a-z]:[\\/]/i.test(p) || /^\\\\/.test(p);
}

/** Pure parser for the PowerShell JSON listing (unit-testable). */
export function parseOneDriveListing(text: string): OneDriveRoot[] {
  if (!text.trim()) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  // PowerShell's ConvertTo-Json serializes a SINGLE-element $out as a bare
  // object, not an array (classic one-vs-many quirk). Coerce the object form
  // so a single discovered root (eg one env-var fallback) is never dropped.
  const arr = Array.isArray(parsed) ? parsed : [parsed];
  const seen = new Set<string>();
  const out: OneDriveRoot[] = [];
  for (const x of arr) {
    if (typeof x !== 'object' || x === null) continue;
    const rawPath = String((x as Record<string, unknown>).Path ?? '');
    if (!isAbsoluteWinPath(rawPath)) continue;
    const accountType = Number((x as Record<string, unknown>).AccountType ?? 0);
    const rawName = String((x as Record<string, unknown>).Name ?? '').trim();
    // Real display name where the OS provides one; otherwise an honest default.
    let name = rawName;
    if (!name) {
      name = accountType >= 1 ? 'OneDrive – Organization' : 'OneDrive';
    } else if (accountType >= 1 && !/onedrive/i.test(name)) {
      name = `OneDrive – ${name}`;
    }
    const key = rawPath.toLowerCase();
    if (seen.has(key)) continue; // never duplicate the same real root
    seen.add(key);
    out.push({ name, path: rawPath });
  }
  return out;
}

/**
 * Discover the real OneDrive root(s) for the current user. Returns an EMPTY
 * list when none exist (no fake OneDrive, no hardcoded user path). Each entry
 * is validated to be an existing directory on this machine.
 */
export async function discoverOneDriveRoots(): Promise<OneDriveRoot[]> {
  if (process.platform !== 'win32') return [];
  const res = await runPowerShell(ONE_DRIVE_SCRIPT, 8000);
  if (res.code !== 0 || !res.stdout.trim()) return [];
  const parsed = parseOneDriveListing(res.stdout);
  // Final real-filesystem validation (belt and suspenders on top of Test-Path).
  const verified: OneDriveRoot[] = [];
  for (const root of parsed) {
    try {
      const st = await fsp.stat(root.path);
      if (st.isDirectory()) verified.push(root);
    } catch {
      // path no longer exists — skip honestly
    }
  }
  return verified;
}

/** Helper for breadcrumb-style labels (no trailing slash for display). */
export function displayPath(p: string): string {
  const norm = path.normalize(p);
  return norm.length > 3 && norm.endsWith('\\') ? norm.slice(0, -1) : norm;
}
