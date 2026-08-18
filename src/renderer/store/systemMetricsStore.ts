import { create } from 'zustand';
import type { SystemMetrics } from '../../shared/systemMetrics';

// ---------------------------------------------------------------------------
// Real system metrics + a short sample history.
//
// The latest snapshot comes from the main-process monitor via IPC. The history
// is accumulated in the renderer from those REAL snapshots only — it exists so
// the HUD can draw tiny sparklines. When a metric is null (N/A) no sample is
// pushed for it, so sparklines never show invented values.
// ---------------------------------------------------------------------------

export interface MetricHistory {
  /** CPU percent samples (real). */
  cpu: number[];
  /** RAM percent samples (real). */
  mem: number[];
  /** GPU percent samples (real, only when telemetry is available). */
  gpu: number[];
  /** Network throughput samples (rx+tx KB/s, real). */
  net: number[];
}

const HISTORY_CAP = 24;

function pushSample(list: number[], value: number | null | undefined): number[] {
  if (value === null || value === undefined || !Number.isFinite(value)) return list;
  return [...list.slice(-(HISTORY_CAP - 1)), value];
}

interface SystemMetricsState {
  metrics: SystemMetrics | null;
  /** Real sample history (newest last), used for HUD sparklines. */
  history: MetricHistory;
  setMetrics(metrics: SystemMetrics): void;
}

export const useSystemMetricsStore = create<SystemMetricsState>()((set, get) => ({
  metrics: null,
  history: { cpu: [], mem: [], gpu: [], net: [] },

  setMetrics: (metrics) => {
    const h = get().history;
    const memPct = metrics.memory ? metrics.memory.percent : null;
    const rx = metrics.network.rxBytesPerSec;
    const tx = metrics.network.txBytesPerSec;
    const netKb = rx !== null || tx !== null ? ((rx ?? 0) + (tx ?? 0)) / 1024 : null;
    set({
      metrics,
      history: {
        cpu: pushSample(h.cpu, metrics.cpu.percent),
        mem: pushSample(h.mem, memPct),
        gpu: pushSample(h.gpu, metrics.gpu.percent),
        net: pushSample(h.net, netKb)
      }
    });
  }
}));
