import * as os from 'node:os';
import { execFile } from 'node:child_process';
import {
  computeCpuPercent,
  detectNetworkState,
  type CpuTimes,
  type MemoryMetric,
  type NetworkMetric,
  type SystemMetrics
} from '../shared/systemMetrics';

// ---------------------------------------------------------------------------
// Real system metrics (main process only).
//
// CPU/RAM come from node:os (delta-based CPU, real memory counters). GPU and
// network *throughput* require OS telemetry that node:os does not expose, so
// they are probed with short-lived, time-boxed child processes (nvidia-smi and
// Windows Performance Counters via PowerShell) — only on Windows, only when
// the metric is genuinely available. Every failure degrades to null and the
// HUD shows an honest N/A / CONNECTED / OFFLINE instead of fabricated data.
//
// One SystemMetricsMonitor instance owns ALL polling (centralized) and cleans
// up its timers on stop() so the renderer never collects metrics itself.
// ---------------------------------------------------------------------------

function runCommand(cmd: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve) => {
    execFile(cmd, args, { windowsHide: true, timeout: timeoutMs, maxBuffer: 1024 * 1024 }, (err, stdout) => {
      if (err) {
        resolve('');
        return;
      }
      resolve(String(stdout).trim());
    });
  });
}

function runPowerShell(script: string, timeoutMs: number): Promise<string> {
  if (process.platform !== 'win32') return Promise.resolve('');
  return runCommand(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
    timeoutMs
  );
}

const NVIDIA_SMI_ARGS = ['--query-gpu=utilization.gpu', '--format=csv,noheader,nounits'];
// InvariantCulture forces '.' decimal separators regardless of the OS locale,
// so the numeric parsing below never depends on the machine's culture.
const INVARIANT_CULTURE =
  "[System.Threading.Thread]::CurrentThread.CurrentCulture = [System.Globalization.CultureInfo]::InvariantCulture;";
const GPU_PS_SCRIPT = [
  INVARIANT_CULTURE,
  "(Get-Counter '\\GPU Engine(*)\\Utilization Percentage' -ErrorAction Stop).CounterSamples",
  "| Measure-Object -Property CookedValue -Maximum",
  "| Select-Object -ExpandProperty Maximum"
].join(' ');
const NET_PS_SCRIPT = [
  INVARIANT_CULTURE,
  "$c = (Get-Counter '\\Network Interface(*)\\Bytes Received/sec','\\Network Interface(*)\\Bytes Sent/sec' -ErrorAction Stop).CounterSamples;",
  "$rx = ($c | Where-Object { $_.Path -like '*Bytes Received/sec*' } | Measure-Object -Property CookedValue -Sum).Sum;",
  "$tx = ($c | Where-Object { $_.Path -like '*Bytes Sent/sec*' } | Measure-Object -Property CookedValue -Sum).Sum;",
  "'{0} {1}' -f $rx, $tx"
].join(' ');

function clampPercent(v: number): number {
  return Math.min(100, Math.max(0, Math.round(v * 10) / 10));
}

// ---------------------------------------------------------------------------
// Individual metric readers (exported for the runtime probe / tests)
// ---------------------------------------------------------------------------

export function readCpuTimes(): CpuTimes {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const c of cpus) {
    idle += c.times.idle;
    total += c.times.idle + c.times.user + c.times.nice + c.times.sys + c.times.irq;
  }
  return { idle, total };
}

export function readMemory(): MemoryMetric {
  const totalBytes = os.totalmem();
  const usedBytes = Math.max(0, totalBytes - os.freemem());
  return {
    usedBytes,
    totalBytes,
    percent: totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 1000) / 10 : 0
  };
}

export function readNetworkState(): NetworkMetric['state'] {
  return detectNetworkState(os.networkInterfaces());
}

/**
 * Real GPU utilization. Tries nvidia-smi first (fast); falls back to Windows
 * Performance Counters. Returns null when no reliable telemetry is available —
 * never a made-up number.
 */
export async function probeGpuUsage(): Promise<number | null> {
  if (process.platform !== 'win32') return null;
  const nvidia = await runCommand('nvidia-smi', NVIDIA_SMI_ARGS, 3000);
  const n = parseInt(nvidia, 10);
  if (Number.isFinite(n) && !Number.isNaN(n)) return clampPercent(n);
  const ps = await runPowerShell(GPU_PS_SCRIPT, 4000);
  const m = ps.match(/(\d+(?:\.\d+)?)/);
  if (m) return clampPercent(parseFloat(m[1]));
  return null;
}

/**
 * Real network throughput (bytes/sec) via Windows Performance Counters.
 * Returns nulls when the OS cannot report it — never fabricated.
 */
export async function probeNetworkThroughput(): Promise<{ rxBytesPerSec: number | null; txBytesPerSec: number | null }> {
  if (process.platform !== 'win32') return { rxBytesPerSec: null, txBytesPerSec: null };
  const out = await runPowerShell(NET_PS_SCRIPT, 4000);
  const m = out.match(/^(-?[\d.]+)\s+(-?[\d.]+)$/);
  if (!m) return { rxBytesPerSec: null, txBytesPerSec: null };
  const rx = parseFloat(m[1]);
  const tx = parseFloat(m[2]);
  return {
    rxBytesPerSec: Number.isFinite(rx) ? Math.max(0, rx) : null,
    txBytesPerSec: Number.isFinite(tx) ? Math.max(0, tx) : null
  };
}

// ---------------------------------------------------------------------------
// Centralized monitor
// ---------------------------------------------------------------------------

export interface SystemMetricsMonitorOptions {
  /** CPU/RAM/network tick interval in ms. */
  intervalMs?: number;
  /** GPU telemetry interval in ms (slower — spawns a child process). */
  gpuIntervalMs?: number;
}

export class SystemMetricsMonitor {
  private timer: NodeJS.Timeout | null = null;
  private gpuTimer: NodeJS.Timeout | null = null;
  private prevCpu: CpuTimes | null = null;
  private netProbeInFlight = false;
  private gpuProbeInFlight = false;
  private lastRx: number | null = null;
  private lastTx: number | null = null;
  private gpuPercent: number | null = null;
  private networkState: NetworkMetric['state'] = 'unknown';
  private lastCpuPercent: number | null = null;
  private readonly intervalMs: number;
  private readonly gpuIntervalMs: number;

  constructor(
    private readonly onMetrics: (metrics: SystemMetrics) => void,
    options: SystemMetricsMonitorOptions = {}
  ) {
    this.intervalMs = options.intervalMs ?? 2000;
    this.gpuIntervalMs = options.gpuIntervalMs ?? 5000;
  }

  getLatest(): SystemMetrics {
    return this.snapshot(Date.now());
  }

  start(): void {
    if (this.timer) return;
    this.prevCpu = readCpuTimes();
    this.networkState = readNetworkState();
    this.timer = setInterval(() => void this.tick(), this.intervalMs);
    this.gpuTimer = setInterval(() => void this.tickGpu(), this.gpuIntervalMs);
    // First snapshot immediately; cpu.percent stays null until sample #2.
    void this.tick();
    void this.tickGpu();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.gpuTimer) {
      clearInterval(this.gpuTimer);
      this.gpuTimer = null;
    }
  }

  private snapshot(timestamp: number): SystemMetrics {
    const memory = readMemory();
    return {
      timestamp,
      cpu: { percent: this.lastCpuPercent },
      memory,
      gpu: { percent: this.gpuPercent },
      network: {
        state: this.networkState,
        rxBytesPerSec: this.lastRx,
        txBytesPerSec: this.lastTx
      }
    };
  }

  private async tick(): Promise<void> {
    const nextCpu = readCpuTimes();
    if (this.prevCpu) {
      this.lastCpuPercent = computeCpuPercent(this.prevCpu, nextCpu);
    }
    this.prevCpu = nextCpu;
    this.networkState = readNetworkState();
    if (this.networkState === 'offline') {
      this.lastRx = null;
      this.lastTx = null;
    }

    // Publish CPU/RAM/NET state immediately — a slow throughput probe must
    // never delay (or stale) the CPU/RAM numbers on the HUD.
    this.onMetrics(this.snapshot(Date.now()));

    // Then fetch real throughput asynchronously (time-boxed) and re-publish
    // when it lands; the in-flight guard prevents overlapping probes.
    if (this.networkState === 'online' && !this.netProbeInFlight) {
      this.netProbeInFlight = true;
      try {
        const tp = await probeNetworkThroughput();
        this.lastRx = tp.rxBytesPerSec;
        this.lastTx = tp.txBytesPerSec;
        this.onMetrics(this.snapshot(Date.now()));
      } finally {
        this.netProbeInFlight = false;
      }
    }
  }

  private async tickGpu(): Promise<void> {
    if (this.gpuProbeInFlight) return;
    this.gpuProbeInFlight = true;
    try {
      this.gpuPercent = await probeGpuUsage();
    } finally {
      this.gpuProbeInFlight = false;
    }
    this.onMetrics(this.snapshot(Date.now()));
  }
}
