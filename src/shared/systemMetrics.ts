// ---------------------------------------------------------------------------
// Real system metrics model (CPU / RAM / GPU / NETWORK).
//
// Everything crossing the IPC boundary is typed here. Values are ONLY ever
// produced by the main-process SystemMetricsMonitor from real OS data — the
// renderer never fabricates a number. When a metric cannot be obtained
// honestly its value is null and the UI renders N/A / CONNECTED / OFFLINE.
// ---------------------------------------------------------------------------

export interface CpuMetric {
  /** 0-100 current utilization; null until a second sample exists (or on error). */
  percent: number | null;
}

export interface MemoryMetric {
  usedBytes: number;
  totalBytes: number;
  /** 0-100 percent used (0-1000 rounded to one decimal). */
  percent: number;
}

export interface GpuMetric {
  /** 0-100 utilization when reliable telemetry exists, else null (GPU N/A). */
  percent: number | null;
}

export interface NetworkMetric {
  /** Derived from the real active interfaces (non-internal with an address). */
  state: 'online' | 'offline' | 'unknown';
  /** Real bytes/sec received; null when the OS does not expose throughput. */
  rxBytesPerSec: number | null;
  /** Real bytes/sec sent; null when the OS does not expose throughput. */
  txBytesPerSec: number | null;
}

export interface SystemMetrics {
  timestamp: number;
  cpu: CpuMetric;
  memory: MemoryMetric | null;
  gpu: GpuMetric;
  network: NetworkMetric;
}

// ---------------------------------------------------------------------------
// Pure helpers (unit-tested; no Node/Electron imports)
// ---------------------------------------------------------------------------

export interface CpuTimes {
  idle: number;
  total: number;
}

/**
 * CPU utilization between two os.cpus() samples. Returns null when the delta
 * is unusable (first sample, counter reset, no elapsed time).
 */
export function computeCpuPercent(prev: CpuTimes, next: CpuTimes): number | null {
  const idleDelta = next.idle - prev.idle;
  const totalDelta = next.total - prev.total;
  if (totalDelta <= 0 || idleDelta < 0 || idleDelta > totalDelta) return null;
  const busy = totalDelta - idleDelta;
  return Math.min(100, Math.max(0, Math.round((busy / totalDelta) * 1000) / 10));
}

/** "12.4 MB/s" style throughput formatting for HUD display. */
export function formatThroughput(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec < 0) return '—';
  if (bytesPerSec < 1024) return `${Math.round(bytesPerSec)} B/s`;
  const units = ['KB/s', 'MB/s', 'GB/s', 'TB/s'];
  let v = bytesPerSec;
  let i = -1;
  do {
    v /= 1024;
    i += 1;
  } while (v >= 1024 && i < units.length - 1);
  return `${v.toFixed(v >= 100 ? 0 : 1)} ${units[i]}`;
}

/** "6.7" style GB formatting for HUD display (one decimal). */
export function formatGigabytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0';
  return (bytes / 1024 ** 3).toFixed(1);
}

/** True when at least one non-internal interface has an IPv4 address. */
export function detectNetworkState(
  interfaces: Record<string, { internal?: boolean; family?: string | number }[] | undefined>
): NetworkMetric['state'] {
  for (const infos of Object.values(interfaces)) {
    for (const info of infos ?? []) {
      if (!info.internal && (info.family === 'IPv4' || info.family === 4)) return 'online';
    }
  }
  return 'offline';
}
