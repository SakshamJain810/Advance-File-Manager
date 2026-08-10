import { filesystemService } from '../services/filesystemService';
import { useSuggestionsStore, fileSuggestion } from '../store/suggestionsStore';
import { useDrivesStore } from '../store/drivesStore';
import { formatBytes } from '../../shared/agentTypes';

// ---------------------------------------------------------------------------
// Intelligence controller: turns real scan results into agent suggestions.
// Every suggestion is derived from actual data returned by the backend —
// nothing is fabricated. Scans are debounced and never run concurrently.
// ---------------------------------------------------------------------------

let scanTimer: ReturnType<typeof setTimeout> | null = null;
let scanInFlight = false;
const MIN_INTERVAL_MS = 15_000; // avoid hammering the filesystem on rapid nav

function debounce(fn: () => void, ms: number): void {
  if (scanTimer) clearTimeout(scanTimer);
  scanTimer = setTimeout(fn, ms);
}

export const intelligenceController = {
  /** Schedule a suggestion scan for a directory (debounced). */
  scheduleScan(dir: string): void {
    if (!dir) return;
    debounce(() => {
      void this.scan(dir);
    }, 600);
  },

  async scan(dir: string): Promise<void> {
    if (scanInFlight) return;
    const store = useSuggestionsStore.getState();
    if (store.scannedDir === dir && store.scannedAt && Date.now() - store.scannedAt < MIN_INTERVAL_MS) {
      return;
    }
    scanInFlight = true;
    store.setLoading(true);
    try {
      const [vizRes, dupRes] = await Promise.all([
        filesystemService.agentFolderVisualization(dir),
        filesystemService.findDuplicateCandidates(dir)
      ]);
      const suggestions = this.build(vizRes.ok && vizRes.data ? vizRes.data : null, dupRes.ok && dupRes.data ? dupRes.data : null, dir);
      useSuggestionsStore.getState().setSuggestions(suggestions, dir);
    } catch (err) {
      useSuggestionsStore.getState().setError(err instanceof Error ? err.message : 'Suggestion scan failed.');
    } finally {
      scanInFlight = false;
    }
  },

  build(
    viz: { largestFiles: { name: string; path: string; size: number }[]; largestFolders: { name: string; path: string; size: number }[]; activity: { last24h: number; last7d: number; totalFiles: number }; fileTypes: { ext: string; size: number }[] } | null,
    duplicates: { files: { path: string }[]; totalSize: number }[] | null,
    dir: string
  ): ReturnType<typeof fileSuggestion>[] {
    const out: ReturnType<typeof fileSuggestion>[] = [];
    let id = 0;
    const next = (): string => `sug-${dir}-${(id += 1)}`;

    // Duplicates — real content-hash scan.
    if (duplicates && duplicates.length > 0) {
      const dupCount = duplicates.reduce((a, g) => a + (g.files.length - 1), 0);
      const dupSize = duplicates.reduce((a, g) => a + g.totalSize, 0);
      out.push(
        fileSuggestion(
          next(),
          `${dupCount} duplicate file${dupCount === 1 ? '' : 's'} detected`,
          `≈ ${formatBytes(dupSize)} recoverable — scan and review them with the agent.`,
          'warning',
          { kind: 'agent', text: 'find duplicate files' }
        )
      );
    }

    // Largest folder.
    if (viz && viz.largestFolders.length > 0) {
      const top = viz.largestFolders[0];
      if (top.size > 0) {
        out.push(
          fileSuggestion(
            next(),
            `"${top.name}" is the largest folder`,
            `${formatBytes(top.size)} — open it to inspect.`,
            'storage',
            { kind: 'navigate', path: top.path }
          )
        );
      }
    }

    // Largest files.
    if (viz && viz.largestFiles.length > 0) {
      const big = viz.largestFiles.slice(0, 3);
      out.push(
        fileSuggestion(
          next(),
          `${big.length} large file${big.length === 1 ? '' : 's'} in this folder`,
          big.map((f) => `${f.name} (${formatBytes(f.size)})`).join(' · '),
          'ai',
          { kind: 'navigate', path: big[0].path }
        )
      );
    }

    // Recent activity.
    if (viz && viz.activity.totalFiles > 0) {
      const recent = viz.activity.last24h;
      if (recent > 0) {
        out.push(
          fileSuggestion(
            next(),
            `${recent} file${recent === 1 ? '' : 's'} changed in the last 24h`,
            'Recently modified files in this folder.',
            'normal',
            { kind: 'agent', text: 'find files modified this week' }
          )
        );
      }
    }

    // Storage pressure from the real drive data.
    const pressured = useDrivesStore
      .getState()
      .drives.filter((d) => d.available && d.capacity && d.used !== undefined && d.used / d.capacity > 0.9);
    if (pressured.length > 0) {
      const d = pressured[0];
      const pct = Math.round((d.used! / d.capacity!) * 100);
      out.push(
        fileSuggestion(
          next(),
          `Storage pressure on ${d.label}`,
          `${pct}% used (${formatBytes(d.free!)} free) — consider cleaning up.`,
          'danger',
          { kind: 'navigate', path: d.path }
        )
      );
    }

    // Dominant file type.
    if (viz && viz.fileTypes.length > 0 && viz.fileTypes[0].size > 0) {
      const topType = viz.fileTypes[0];
      out.push(
        fileSuggestion(
          next(),
          `".${topType.ext}" dominates storage`,
          `${formatBytes(topType.size)} of content is this type.`,
          'normal',
          { kind: 'agent', text: `find .${topType.ext} files` }
        )
      );
    }

    return out.slice(0, 6);
  }
};
