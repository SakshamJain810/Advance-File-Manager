import { create } from 'zustand';
import type { AIProviderConfig, AIProviderDefaults, AIModelInfo, AIProviderKind, AIProviderStatus } from '../../shared/providerTypes';

interface AIProviderState {
  status: AIProviderStatus | null;
  /** Models of the ACTIVE provider (from real discovery). */
  models: AIModelInfo[];
  loaded: boolean;
  busy: boolean;
  error: string | null;

  setStatus(status: AIProviderStatus | null): void;
  setModels(models: AIModelInfo[]): void;
  setLoaded(loaded: boolean): void;
  setBusy(busy: boolean): void;
  setError(error: string | null): void;
  configFor(id: AIProviderKind): AIProviderConfig | null;
  defaults(): AIProviderDefaults;
}

const EMPTY_DEFAULTS: AIProviderDefaults = { textModel: null, visionModel: null, agentModel: null };

export const useAIProviderStore = create<AIProviderState>()((set, get) => ({
  status: null,
  models: [],
  loaded: false,
  busy: false,
  error: null,

  setStatus: (status) => set({ status }),
  setModels: (models) => set({ models }),
  setLoaded: (loaded) => set({ loaded }),
  setBusy: (busy) => set({ busy }),
  setError: (error) => set({ error }),
  configFor: (id) => get().status?.providers.find((p) => p.providerId === id) ?? null,
  defaults: () => get().status?.defaults ?? EMPTY_DEFAULTS
}));
