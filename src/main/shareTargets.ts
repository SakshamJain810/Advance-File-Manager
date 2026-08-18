import { execFile } from 'node:child_process';

// ---------------------------------------------------------------------------
// Real Windows share-target discovery (UWP share contracts).
//
// Apps that can receive shares declare a `uap:ShareTarget` in their package
// manifest. We enumerate the CURRENT USER's installed packages with
// Get-AppxPackage and parse each AppxManifest.xml for share targets — the same
// data the Windows Share UI uses. Nothing is hardcoded: whatever this PC has
// registered is what comes back; an empty result means no share targets.
// ---------------------------------------------------------------------------

export interface ShareTargetInfo {
  /** Package name (real). */
  name: string;
  /** Human display name from the package manifest (real). */
  displayName: string;
  packageFamily: string;
  /** Real data formats the app declares it can receive (eg "StorageItems"). */
  dataFormats: string[];
}

function runPowerShell(script: string, timeoutMs: number): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve({ code: 1, stdout: '', stderr: 'Share targets are only available on Windows.' });
      return;
    }
    // -EncodedCommand (Base64 UTF-16) so complex quoting inside the script is
    // never mangled by command-line parsing.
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

// Parses every installed package manifest for uap:ShareTarget / uap3:ShareTarget
// declarations and emits {name, displayName, packageFamily, dataFormats} rows.
// The DisplayName XPath is a SINGLE-quoted PowerShell string so the inner double
// quotes are literal (safe inside `-Command`); ms-resource: placeholders fall
// back to the real package name.
const DISCOVER_SCRIPT = [
  '[System.Threading.Thread]::CurrentThread.CurrentCulture = [System.Globalization.CultureInfo]::InvariantCulture;',
  '$out = @();',
  'foreach ($pkg in @(Get-AppxPackage)) {',
  '  $manifest = Join-Path $pkg.InstallLocation "AppxManifest.xml";',
  '  if (-not (Test-Path -LiteralPath $manifest)) { continue };',
  '  try {',
  '    [xml]$xml = Get-Content -LiteralPath $manifest -Raw;',
  '    $ns = New-Object System.Xml.XmlNamespaceManager($xml.NameTable);',
  '    $ns.AddNamespace("uap", "http://schemas.microsoft.com/appx/manifest/uap/windows10");',
  '    $ns.AddNamespace("uap3", "http://schemas.microsoft.com/appx/manifest/uap/windows10/3");',
  '    $targets = @();',
  '    foreach ($n in $xml.SelectNodes("//uap:ShareTarget", $ns)) { $targets += [string]$n.dataFormat };',
  '    foreach ($n in $xml.SelectNodes("//uap3:ShareTarget", $ns)) { $targets += [string]$n.dataFormat };',
  '    if ($targets.Count -gt 0) {',
  '      $display = $pkg.Name;',
  '      try {',
  "        $prop = $xml.SelectSingleNode('//*[local-name()=\"Properties\"]/*[local-name()=\"DisplayName\"]');",
  '        if ($prop -and $prop.InnerText) { $display = $prop.InnerText };',
  '      } catch {}',
  "      if ([string]$display -like 'ms-resource:*') { $display = $pkg.Name };",
  '      $out += [PSCustomObject]@{ Name = [string]$pkg.Name; DisplayName = [string]$display; PackageFamily = [string]$pkg.PackageFamilyName; DataFormats = ($targets -join ",") };',
  '    };',
  '  } catch {}',
  '};',
  '$out | ConvertTo-Json -Compress'
].join(' ');

export async function discoverShareTargets(): Promise<ShareTargetInfo[]> {
  const res = await runPowerShell(DISCOVER_SCRIPT, 30000);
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
  return arr
    .filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null)
    .map((x) => ({
      name: String(x.Name ?? ''),
      displayName: String(x.DisplayName ?? x.Name ?? ''),
      packageFamily: String(x.PackageFamily ?? ''),
      dataFormats: String(x.DataFormats ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)
    }))
    .filter((t) => t.name.length > 0);
}
