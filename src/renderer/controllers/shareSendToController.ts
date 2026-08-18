import { filesystemService } from '../services/filesystemService';
import { useShareSendToStore } from '../store/shareSendToStore';
import { useToastStore } from '../store/toastStore';
import type { ShareDestination } from '../../shared/shareTypes';
import type { EntryKind } from '../../shared/types';

// ---------------------------------------------------------------------------
// Unified Share / Send To controller (single shared implementation for the
// Explorer, Agent Results, and the agent itself).
// ---------------------------------------------------------------------------

function selectionSummary(kinds: EntryKind[]): { hasFolders: boolean; count: number } {
  return { hasFolders: kinds.includes('directory'), count: kinds.length };
}

/** True when a real destination can receive this exact selection. */
export function destinationCompatible(dest: ShareDestination, kinds: EntryKind[]): boolean {
  const { hasFolders, count } = selectionSummary(kinds);
  if (count > 1 && !dest.supportsMultiple) return false;
  if (hasFolders && !dest.supportsFolders) return false;
  return true;
}

export const shareSendToController = {
  /** Open the unified panel for the current selection and discover real destinations. */
  async open(paths: string[], kinds: EntryKind[]): Promise<void> {
    if (!paths || paths.length === 0) return;
    useShareSendToStore.getState().open(paths, kinds);
    await this.discover(false);
  },

  /** Refresh discovery (force = re-enumerate Windows; false = short cache). */
  async discover(force: boolean): Promise<void> {
    const s = useShareSendToStore.getState();
    if (!s.isOpen) return;
    s.setLoading(true);
    s.setError(null);
    const res = await filesystemService.shareDiscover(force);
    if (!useShareSendToStore.getState().isOpen) return; // closed meanwhile
    if (!res.ok || !res.data) {
      useShareSendToStore.getState().setError(res.error ?? 'Could not discover destinations.');
      return;
    }
    useShareSendToStore.getState().setDestinations(res.data.destinations);
    useShareSendToStore.getState().setWarnings(res.data.warnings);
  },

  /** Execute a real destination with the current selection. Never fakes a result. */
  async execute(dest: ShareDestination): Promise<void> {
    const s = useShareSendToStore.getState();
    if (!s.isOpen || s.executingId) return;
    if (!destinationCompatible(dest, s.selectionKinds)) {
      useToastStore.getState().push('error', 'Cannot send', `${s.selectionPaths.length} selected item(s) cannot be sent to ${dest.displayName}.`, 5000);
      return;
    }
    s.setExecuting(dest.id);
    const res = await filesystemService.shareExecute(dest.id, s.selectionPaths);
    useShareSendToStore.getState().setExecuting(null);
    if (!res.ok || !res.data || !res.data.ok) {
      useToastStore.getState().push('error', 'Share / Send To failed', res.error ?? res.data?.error ?? 'Windows could not execute this destination.', 6000);
      return;
    }
    // Real success only — record usage history and close.
    useShareSendToStore.getState().recordSuccess(dest.id);
    useToastStore.getState().push('success', dest.displayName, res.data.executed, 4000);
    useShareSendToStore.getState().close();
  },

  close(): void {
    useShareSendToStore.getState().close();
  }
};
