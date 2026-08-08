import type { AfmEvents } from '../../shared/events';

type Handler<T> = (payload: T) => void;

const handlers = new Map<keyof AfmEvents, Set<Handler<never>>>();

export const eventBus = {
  on<K extends keyof AfmEvents>(event: K, handler: Handler<AfmEvents[K]>): () => void {
    let set = handlers.get(event);
    if (!set) {
      set = new Set();
      handlers.set(event, set);
    }
    const h = handler as Handler<never>;
    set.add(h);
    return () => set?.delete(h);
  },
  emit<K extends keyof AfmEvents>(event: K, payload: AfmEvents[K]): void {
    const set = handlers.get(event);
    if (!set) return;
    for (const h of set) {
      (h as Handler<AfmEvents[K]>)(payload);
    }
  }
};
