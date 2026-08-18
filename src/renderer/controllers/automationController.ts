import { useAutomationStore } from '../store/automationStore';
import { filesystemService } from '../services/filesystemService';
import type { AutomationCreateInput } from '../../shared/types';

export const automationController = {
  async load(): Promise<void> {
    const store = useAutomationStore.getState();
    store.setLoading(true);
    const res = await filesystemService.automationList();
    if (res.ok && res.data) {
      store.setTasks(res.data);
      store.setError(null);
    } else {
      store.setError(res.error ?? 'Could not load automations.');
    }
    store.setLoading(false);
  },

  async create(input: AutomationCreateInput): Promise<boolean> {
    const res = await filesystemService.automationCreate(input);
    if (!res.ok || !res.data) {
      useAutomationStore.getState().setError(res.error ?? 'Could not create automation.');
      return false;
    }
    await this.load();
    return true;
  },

  async update(id: string, patch: Parameters<typeof filesystemService.automationUpdate>[1]): Promise<boolean> {
    const res = await filesystemService.automationUpdate(id, patch);
    if (!res.ok) {
      useAutomationStore.getState().setError(res.error ?? 'Could not update automation.');
      return false;
    }
    await this.load();
    return true;
  },

  async remove(id: string): Promise<void> {
    await filesystemService.automationDelete(id);
    await this.load();
  },

  async runNow(id: string): Promise<void> {
    const store = useAutomationStore.getState();
    if (store.runningId) return; // no concurrent manual runs
    store.setRunningId(id);
    store.setError(null);
    const res = await filesystemService.automationRun(id);
    store.setRunningId(null);
    if (res.ok && res.data) {
      store.recordResult(res.data);
      await this.load();
    } else {
      store.setError(res.error ?? 'Automation run failed.');
    }
  },

  async tick(): Promise<void> {
    const res = await filesystemService.automationTick();
    if (res.ok && res.data) {
      for (const r of res.data) useAutomationStore.getState().recordResult(r);
      await this.load();
    }
  }
};
