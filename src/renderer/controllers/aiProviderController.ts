import { useAIProviderStore } from '../store/aiProviderStore';
import { filesystemService } from '../services/filesystemService';
import { eventBus } from '../core/eventBus';
import type { AIProviderDefaults, AIProviderKind, AIProviderSaveInput } from '../../shared/providerTypes';

export const aiProviderController = {
  async refresh(): Promise<void> {
    const res = await filesystemService.aiProviderStatus();
    if (res.ok && res.data) {
      useAIProviderStore.getState().setStatus(res.data);
      useAIProviderStore.getState().setModels(res.data.models);
      useAIProviderStore.getState().setLoaded(true);
    } else {
      useAIProviderStore.getState().setError(res.error ?? 'Could not load AI provider status.');
      useAIProviderStore.getState().setLoaded(true);
    }
  },

  async save(input: AIProviderSaveInput): Promise<boolean> {
    useAIProviderStore.getState().setBusy(true);
    useAIProviderStore.getState().setError(null);
    try {
      const res = await filesystemService.aiProviderSave(input);
      if (!res.ok || !res.data) {
        useAIProviderStore.getState().setError(res.error ?? 'Could not save the provider.');
        eventBus.emit('OperationFailed', { operation: 'SaveProvider', error: res.error ?? 'Save failed.' });
        return false;
      }
      await this.refresh();
      return true;
    } finally {
      useAIProviderStore.getState().setBusy(false);
    }
  },

  async setActive(providerId: AIProviderKind | null): Promise<boolean> {
    const res = await filesystemService.aiProviderSetActive(providerId);
    if (res.ok && res.data) {
      useAIProviderStore.getState().setStatus(res.data);
      useAIProviderStore.getState().setModels(res.data.models);
      // Vision status may have changed with the active provider.
      await this.refresh();
      return true;
    }
    useAIProviderStore.getState().setError(res.error ?? 'Could not switch the active provider.');
    return false;
  },

  async setDefaults(defaults: AIProviderDefaults): Promise<boolean> {
    const res = await filesystemService.aiProviderSetDefaults(defaults);
    if (res.ok && res.data) {
      useAIProviderStore.getState().setStatus(res.data);
      await this.refresh();
      return true;
    }
    useAIProviderStore.getState().setError(res.error ?? 'Could not save model defaults.');
    return false;
  },

  async testConnection(providerId: AIProviderKind, baseUrl: string | null, apiKey: string): Promise<string | null> {
    useAIProviderStore.getState().setBusy(true);
    try {
      const res = await filesystemService.aiProviderTestConnection(providerId, baseUrl, apiKey);
      if (!res.ok || !res.data) return res.error ?? 'Connection test failed.';
      const t = res.data;
      if (t.ok) {
        await this.refresh();
        const caps = t.capabilities
          ? [t.capabilities.text && 'Text', t.capabilities.vision && 'Vision', t.capabilities.toolCalling && 'Tools', t.capabilities.streaming && 'Streaming']
              .filter(Boolean)
              .join(' / ')
          : '';
        return `Connected · ${t.model ?? 'model'}${caps ? ` · ${caps}` : ''}`;
      }
      return t.message || 'Connection failed.';
    } finally {
      useAIProviderStore.getState().setBusy(false);
    }
  },

  async listModels(providerId: AIProviderKind, baseUrl: string | null): Promise<string[]> {
    const res = await filesystemService.aiProviderListModels(providerId, baseUrl);
    if (res.ok && res.data) return res.data.map((m) => m.id);
    return [];
  },

  async clearKey(providerId: AIProviderKind): Promise<boolean> {
    const res = await filesystemService.aiProviderClearKey(providerId);
    if (res.ok) {
      await this.refresh();
      return true;
    }
    useAIProviderStore.getState().setError(res.error ?? 'Could not clear the API key.');
    return false;
  },

};
