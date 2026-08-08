import { useAnalyticsStore } from '../store/analyticsStore';
import { filesystemService } from '../services/filesystemService';
import { eventBus } from '../core/eventBus';

export const analyticsController = {
  async analyze(dir: string | null): Promise<void> {
    const target = dir ?? useAnalyticsStore.getState().analytics?.rootDir ?? null;
    if (!target) return;
    const id = useAnalyticsStore.getState().beginAnalytics();
    const res = await filesystemService.analyzeDirectory(target);
    if (!res.ok || !res.data) {
      useAnalyticsStore.getState().failAnalytics(id, res.error ?? 'Analysis failed.');
      eventBus.emit('OperationFailed', { operation: 'Analyze', error: res.error ?? 'Analysis failed.' });
      return;
    }
    useAnalyticsStore.getState().completeAnalytics(id, res.data);
  },

  async findCleanup(dir: string | null): Promise<void> {
    const target = dir ?? useAnalyticsStore.getState().cleanup?.rootDir ?? null;
    if (!target) return;
    const id = useAnalyticsStore.getState().beginCleanup();
    const res = await filesystemService.findCleanupCandidates(target);
    if (!res.ok || !res.data) {
      useAnalyticsStore.getState().failCleanup(id, res.error ?? 'Cleanup scan failed.');
      eventBus.emit('OperationFailed', { operation: 'Cleanup', error: res.error ?? 'Cleanup scan failed.' });
      return;
    }
    useAnalyticsStore.getState().completeCleanup(id, res.data);
  },

  clear(): void {
    useAnalyticsStore.getState().clearAll();
  }
};
