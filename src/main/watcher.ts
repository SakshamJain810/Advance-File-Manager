import { watch, type FSWatcher } from 'node:fs';
import type { WebContents } from 'electron';
import { IPC } from '../shared/ipc';

/**
 * Directory watcher registry. One watcher per watched path, shared across
 * renderers (we only have one window). Debounced notifications to avoid
 * refresh storms (eg. during large copies).
 */
const watchers = new Map<string, FSWatcher>();
const pendingTimers = new Map<string, NodeJS.Timeout>();

let sender: WebContents | null = null;

export function setWatcherSender(contents: WebContents | null): void {
  sender = contents;
}

function notify(dir: string): void {
  const existing = pendingTimers.get(dir);
  if (existing) clearTimeout(existing);
  const timer = setTimeout(() => {
    pendingTimers.delete(dir);
    if (sender && !sender.isDestroyed()) {
      sender.send(IPC.directoryChanged, { path: dir });
    }
  }, 250);
  pendingTimers.set(dir, timer);
}

export function watchDirectory(dir: string): void {
  if (watchers.has(dir)) return;
  try {
    const w = watch(dir, { persistent: false }, () => notify(dir));
    w.on('error', () => {
      // Directory removed/unreadable — drop the watcher.
      unwatchDirectory(dir);
    });
    watchers.set(dir, w);
  } catch {
    // unsupported path — ignore; live refresh is best-effort
  }
}

export function unwatchDirectory(dir: string): void {
  const w = watchers.get(dir);
  if (w) {
    watchers.delete(dir);
    try {
      w.close();
    } catch {
      // already closed
    }
  }
  const t = pendingTimers.get(dir);
  if (t) {
    clearTimeout(t);
    pendingTimers.delete(dir);
  }
}

export function stopAllWatchers(): void {
  for (const dir of [...watchers.keys()]) unwatchDirectory(dir);
}
