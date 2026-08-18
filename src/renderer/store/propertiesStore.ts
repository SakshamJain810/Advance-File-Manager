import { create } from 'zustand';
import type { FileProperties, PreviewData } from '../../shared/types';

interface PropertiesState {
  /** Path whose properties are being shown (null = closed). */
  path: string | null;
  props: FileProperties | null;
  hash: string | null;
  loading: boolean;
  hashing: boolean;
  error: string | null;
  /** Contextual preview of the selected file (real content, never fabricated). */
  preview: PreviewData | null;
  previewLoading: boolean;

  open(path: string): void;
  close(): void;
  setProps(props: FileProperties): void;
  setHash(hash: string | null): void;
  setLoading(loading: boolean): void;
  setHashing(hashing: boolean): void;
  setError(error: string | null): void;
  setPreview(preview: PreviewData | null): void;
  setPreviewLoading(loading: boolean): void;
}

export const usePropertiesStore = create<PropertiesState>()((set) => ({
  path: null,
  props: null,
  hash: null,
  loading: false,
  hashing: false,
  error: null,
  preview: null,
  previewLoading: false,

  open: (path) =>
    set({ path, props: null, hash: null, loading: false, hashing: false, error: null, preview: null, previewLoading: false }),
  close: () =>
    set({ path: null, props: null, hash: null, loading: false, hashing: false, error: null, preview: null, previewLoading: false }),
  setProps: (props) => set({ props, loading: false }),
  setHash: (hash) => set({ hash, hashing: false }),
  setLoading: (loading) => set({ loading }),
  setHashing: (hashing) => set({ hashing }),
  setError: (error) => set({ error, loading: false, hashing: false, previewLoading: false }),
  setPreview: (preview) => set({ preview, previewLoading: false }),
  setPreviewLoading: (previewLoading) => set({ previewLoading })
}));
