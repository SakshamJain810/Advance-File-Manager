import { execFile } from 'node:child_process';
import { promises as fsp } from 'node:fs';

// ---------------------------------------------------------------------------
// Native Windows Share Sheet.
//
// Windows exposes the share sheet through the UWP DataTransferManager. The
// Electron renderer never touches it; this module runs a REAL invocation and
// returns whatever Windows actually does. The share sheet itself decides which
// targets it shows. If Windows refuses to open the sheet (eg "the app is in
// the background", which is deterministic for spawned helper processes), the
// REAL reason is returned — never a fake dialog, never fake success.
// ---------------------------------------------------------------------------

function runPowerShell(script: string, timeoutMs: number): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve({ code: 1, stdout: '', stderr: 'Windows Share Sheet is only available on Windows.' });
      return;
    }
    // -EncodedCommand (Base64 UTF-16) so embedded quotes can never be mangled.
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { windowsHide: true, timeout: timeoutMs, maxBuffer: 1024 * 1024 },
      (err, stdout, stderr) => {
        const code = err && typeof (err as { code?: unknown }).code === 'number' ? ((err as { code: number }).code) : err ? 1 : 0;
        resolve({ code, stdout: String(stdout), stderr: String(stderr) });
      }
    );
  });
}

function psQuote(s: string): string {
  return `'${s.replace(/'/g, "''")}'`;
}

/**
 * Try to open the REAL Windows Share Sheet with the selected items attached.
 * Returns the exact Windows outcome: ok:true only when Windows opened the
 * sheet; otherwise the genuine failure reason.
 */
export async function openWindowsShareSheet(paths: string[]): Promise<{ ok: boolean; error?: string }> {
  // Only real, existing items are shareable — validate first, never guess.
  const existing: string[] = [];
  for (const p of paths) {
    try {
      await fsp.stat(p);
      existing.push(p);
    } catch {
      // drop missing items; if none remain, report honestly below
    }
  }
  if (existing.length === 0) {
    return { ok: false, error: 'The selected item(s) no longer exist.' };
  }

  const script = [
    '[System.Threading.Thread]::CurrentThread.CurrentCulture = [System.Globalization.CultureInfo]::InvariantCulture;',
    'try {',
    '  [Windows.ApplicationModel.DataTransfer.DataTransferManager, Windows.ApplicationModel.DataTransfer, ContentType = WindowsRuntime] | Out-Null;',
    '  $dtm = [Windows.ApplicationModel.DataTransfer.DataTransferManager]::GetForCurrentView();',
    '  $handler = [Windows.ApplicationModel.DataTransfer.TypedEventHandler[Windows.ApplicationModel.DataTransfer.DataTransferManager, Windows.ApplicationModel.DataTransfer.DataRequestedEventArgs]] {',
    '    param($sender, $args)',
    '    $req = $args.Request;',
    '    $dp = $req.Data;',
    '    $dp.Properties.Title = "AFM-X";',
    `    $items = @(${existing.map((p) => psQuote(p)).join(',')});`,
    '    $stor = New-Object System.Collections.Generic.List[Windows.Storage.IStorageItem];',
    '    foreach ($f in $items) {',
    '      $sf = [Windows.Storage.StorageFile]::GetFileFromPathAsync($f).GetAwaiter().GetResult();',
    '      if ($sf) { $stor.Add($sf) };',
    '    };',
    '    $dp.SetStorageItems($stor);',
    '  };',
    '  $dtm.add_DataRequested($handler);',
    '  [Windows.ApplicationModel.DataTransfer.DataTransferManager]::ShowShareUI();',
    '  Write-Output "SHARE_UI_SHOWN";',
    '} catch {',
    '  Write-Output ("ERROR " + $_.Exception.Message);',
    '}'
  ].join(' ');

  const res = await runPowerShell(script, 15000);
  if (res.stdout.includes('SHARE_UI_SHOWN')) {
    return { ok: true };
  }
  const m = res.stdout.match(/ERROR\s+(.+)$/m) ?? res.stderr.match(/ERROR\s+(.+)$/m);
  if (m) {
    const reason = m[1].trim();
    if (/background/i.test(reason) || /Element not found/i.test(reason) || /GetForCurrentView/i.test(reason)) {
      // Windows refuses to open the sheet from a process without a foreground
      // window — the real, deterministic limitation for a helper process.
      return {
        ok: false,
        error: 'Windows Share Sheet could not be initialized: it requires a foreground app window, which a launched helper process does not have.'
      };
    }
    return { ok: false, error: `Windows Share Sheet could not be initialized: ${reason}` };
  }
  return { ok: false, error: 'Windows Share Sheet could not be initialized (unexpected Windows response).' };
}
