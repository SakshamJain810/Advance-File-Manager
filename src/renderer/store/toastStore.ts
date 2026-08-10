import { create } from 'zustand';

export type ToastKind = 'info' | 'success' | 'error' | 'warning' | 'ai';

export interface Toast {
  id: string;
  kind: ToastKind;
  title: string;
  message?: string;
  /** ms before auto-dismiss; 0 = sticky. */
  duration: number;
}

interface ToastState {
  toasts: Toast[];
  push(kind: ToastKind, title: string, message?: string, duration?: number): void;
  dismiss(id: string): void;
}

let toastCounter = 0;
function nextId(): string {
  toastCounter += 1;
  return `toast-${Date.now().toString(36)}-${toastCounter}`;
}

export const useToastStore = create<ToastState>()((set, get) => ({
  toasts: [],

  push: (kind, title, message, duration = 4200) => {
    const toast: Toast = { id: nextId(), kind, title, message, duration };
    set({ toasts: [...get().toasts, toast].slice(-4) });
    if (duration > 0) {
      setTimeout(() => {
        useToastStore.getState().dismiss(toast.id);
      }, duration);
    }
  },

  dismiss: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) })
}));
