import { filesystemService } from '../services/filesystemService';
import { useSystemMetricsStore } from '../store/systemMetricsStore';

/**
 * Subscribes to the real system-metrics stream (polled once, in the main
 * process) and applies snapshots to the store. No polling happens here and no
 * Node APIs are exposed to the renderer — it only consumes typed IPC events.
 */
export const systemMetricsController = {
  initialize(): void {
    filesystemService.onSystemMetrics((metrics) => {
      useSystemMetricsStore.getState().setMetrics(metrics);
    });
    // Grab the latest snapshot immediately so the HUD isn't empty on startup.
    void filesystemService.getSystemMetrics().then((res) => {
      if (res.ok && res.data) {
        useSystemMetricsStore.getState().setMetrics(res.data);
      }
    });
  }
};
