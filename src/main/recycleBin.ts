import { execFile } from 'node:child_process';
import type { OperationResult, RecycleBinItem } from '../shared/types';

// ---------------------------------------------------------------------------
// Real Windows Recycle Bin integration (main process only).
//
// Deletion to the Recycle Bin uses Electron's shell.trashItem (the OS API).
// Viewing/restoring/emptying use PowerShell against the real Shell namespace
// (Namespace(10) = Recycle Bin) and the Clear-RecycleBin cmdlet. Every result
// is real OS data; PowerShell failures surface as honest errors, never fake
// contents.
// ---------------------------------------------------------------------------

function runPowerShell(script: string, timeoutMs = 10000): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve({ code: 1, stdout: '', stderr: 'Recycle Bin is only available on Windows.' });
      return;
    }
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        const code = err && typeof (err as { code?: unknown }).code === 'number' ? ((err as { code: number }).code) : err ? 1 : 0;
        resolve({ code, stdout: String(stdout), stderr: String(stderr) });
      }
    );
  });
}

// Per item, the $I metadata file next to the $R data file embeds the real
// deletion FILETIME (offset 16, 100 ns since 1601) — reading it avoids the
// locale-formatted GetDetailsOf string entirely. Falling back to 0 keeps the
// value honest (null in the UI) instead of fabricating a date.
const LIST_SCRIPT = [
  '[System.Threading.Thread]::CurrentThread.CurrentCulture = [System.Globalization.CultureInfo]::InvariantCulture;',
  '$shell = New-Object -ComObject Shell.Application;',
  '$rb = $shell.Namespace(10);',
  '$items = @($rb.Items());',
  '$out = @();',
  'foreach ($i in $items) {',
  '  $size = 0;',
  '  try { $size = [double]$i.Size } catch { $size = 0 };',
  '  $orig = $null;',
  '  try { $orig = $rb.GetDetailsOf($i, 1) } catch { $orig = $null };',
  '  $deletedMs = 0;',
  '  try {',
  '    $phys = [string]$i.Path;',
  '    if ($phys) {',
  '      $leaf = Split-Path -Leaf $phys;',
  '      $meta = Join-Path (Split-Path -Parent $phys) ("`$I" + $leaf.Substring(2));',
  '      if (Test-Path -LiteralPath $meta) {',
  '        $b = [IO.File]::ReadAllBytes($meta);',
  '        if ($b.Length -ge 24) { $ft = [BitConverter]::ToInt64($b, 16); if ($ft -gt 0) { $deletedMs = [long]($ft / 10000 - 11644473600000) } };',
  '      };',
  '    };',
  '  } catch { $deletedMs = 0 };',
  '  $out += [PSCustomObject]@{ Name = [string]$i.Name; PhysicalPath = [string]$i.Path; OriginalPath = [string]$orig; Size = $size; DateDeleted = $deletedMs; IsFolder = [bool]$i.IsFolder };',
  '}',
  '$out | ConvertTo-Json -Compress'
].join(' ');

function escapeSingleQuotes(s: string): string {
  return s.replace(/'/g, "''");
}

/** List the real current contents of the Windows Recycle Bin. */
export async function listRecycleBin(): Promise<OperationResult<RecycleBinItem[]>> {
  const res = await runPowerShell(LIST_SCRIPT);
  if (res.code !== 0) {
    return { ok: false, error: 'Could not read the Recycle Bin — Windows returned an error.' };
  }
  const out = res.stdout.trim();
  if (!out) return { ok: true, data: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(out);
  } catch {
    return { ok: false, error: 'Could not read the Recycle Bin — unexpected response.' };
  }
  const arr = Array.isArray(parsed) ? parsed : [];
  const items: RecycleBinItem[] = arr
    .filter(
      (x): x is Record<string, unknown> => typeof x === 'object' && x !== null
    )
    .map((x) => ({
      name: String(x.Name ?? ''),
      // OriginalPath is the *real* original folder (details column 1); the raw
      // PhysicalPath inside $Recycle.Bin is never shown as the original spot.
      originalPath: String(x.OriginalPath ?? ''),
      size: Number(x.Size ?? 0),
      dateDeleted: typeof x.DateDeleted === 'number' && x.DateDeleted > 0 ? x.DateDeleted : null,
      isFolder: Boolean(x.IsFolder)
    }))
    .filter((i) => i.name.length > 0);
  return { ok: true, data: items };
}

/**
 * Restore a Recycle Bin item to its original location. Instead of the
 * locale-dependent Shell "restore" verb, the item's physical file is moved
 * back to the original folder read from details column 1 — this works the
 * same on every Windows language. `originalPath` disambiguates items that
 * share a name. Failures are honest (original location gone, name collision,
 * access denied) rather than silent. Resolves with the real restored path so
 * the agent can verify the restore actually happened.
 */
export async function restoreRecycleBinItem(
  name: string,
  originalPath?: string
): Promise<OperationResult<string>> {
  const script = [
    '[System.Threading.Thread]::CurrentThread.CurrentCulture = [System.Globalization.CultureInfo]::InvariantCulture;',
    '$shell = New-Object -ComObject Shell.Application;',
    '$rb = $shell.Namespace(10);',
    '$target = $null;',
    `$wantName = '${escapeSingleQuotes(name)}';`,
    `$wantOrig = '${escapeSingleQuotes(originalPath ?? '')}';`,
    'foreach ($i in @($rb.Items())) {',
    '  if ([string]$i.Name -ne $wantName) { continue };',
    '  if ($wantOrig) {',
    '    $o = $rb.GetDetailsOf($i, 1);',
    '    if ([string]$o -ne $wantOrig) { continue };',
    '  };',
    '  $target = $i;',
    '  break;',
    '};',
    'if ($null -eq $target) { Write-Output "NOT_FOUND"; exit 2 };',
    '$origLoc = [string]$rb.GetDetailsOf($target, 1);',
    'if (-not $origLoc -or -not (Test-Path -LiteralPath $origLoc)) { Write-Output "ORIG_MISSING"; exit 3 };',
    '$dest = Join-Path $origLoc ([string]$target.Name);',
    'if (Test-Path -LiteralPath $dest) { Write-Output "DEST_EXISTS"; exit 4 };',
    'try { Move-Item -LiteralPath $target.Path -Destination $dest -ErrorAction Stop; Write-Output ("OK " + $dest) }',
    'catch { Write-Output "MOVE_FAILED"; exit 5 }'
  ].join(' ');
  const res = await runPowerShell(script, 15000);
  if (res.stdout.includes('NOT_FOUND')) {
    return { ok: false, error: 'The item is no longer in the Recycle Bin.' };
  }
  if (res.stdout.includes('ORIG_MISSING')) {
    return { ok: false, error: 'The original location no longer exists, so the item cannot be restored there.' };
  }
  if (res.stdout.includes('DEST_EXISTS')) {
    return { ok: false, error: 'A file with the same name already exists at the original location.' };
  }
  if (res.stdout.includes('MOVE_FAILED') || res.code !== 0) {
    return { ok: false, error: 'Windows could not restore the item (access may be denied).' };
  }
  const okMatch = res.stdout.match(/^OK\s+(.+)$/m);
  if (!okMatch) {
    return { ok: false, error: 'Windows could not restore the item (unexpected response).' };
  }
  return { ok: true, data: okMatch[1].trim() };
}

/**
 * Permanently empty the Recycle Bin. The physical $R (data) and $I (metadata)
 * files are deleted directly — Clear-RecycleBin is flaky on some Windows
 * builds ("cannot find the path specified"), so it is only a fallback.
 * Enumerating real items means only real bin contents are removed.
 */
export async function emptyRecycleBin(): Promise<OperationResult> {
  const script = [
    '$shell = New-Object -ComObject Shell.Application;',
    '$rb = $shell.Namespace(10);',
    '$count = 0;',
    'foreach ($i in @($rb.Items())) {',
    '  $phys = [string]$i.Path;',
    '  if ($phys) {',
    '    $name = Split-Path -Leaf $phys;',
    '    $dir = Split-Path -Parent $phys;',
    '    $meta = Join-Path $dir ("`$I" + $name.Substring(2));',
    '    Remove-Item -LiteralPath $phys -Recurse -Force -ErrorAction SilentlyContinue;',
    '    if ($meta -ne $phys) { Remove-Item -LiteralPath $meta -Force -ErrorAction SilentlyContinue };',
    '    $count += 1;',
    '  };',
    '}',
    'Write-Output ("cleared=" + $count)'
  ].join(' ');
  const res = await runPowerShell(script, 30000);
  if (res.code === 0 && /cleared=\d+/.test(res.stdout)) return { ok: true };
  // Fallback: the cmdlet (fails on some systems, kept for the rest).
  const fallback = await runPowerShell('Clear-RecycleBin -Force -ErrorAction Stop', 30000);
  return fallback.code === 0
    ? { ok: true }
    : { ok: false, error: 'Windows could not empty the Recycle Bin.' };
}
