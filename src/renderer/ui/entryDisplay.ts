import type { FileEntry } from '../../shared/types';
import type { GroupBy } from '../store/viewStore';

/** Display name honoring the "show file extensions" preference (display only). */
export function displayName(entry: FileEntry, showExtensions: boolean): string {
  if (showExtensions || entry.kind === 'directory') return entry.name;
  const dot = entry.name.lastIndexOf('.');
  if (dot <= 0) return entry.name;
  // Files like ".gitignore" keep their leading dot (no extension to hide).
  if (dot === 0) return entry.name;
  return entry.name.slice(0, dot);
}

export function fileExtension(entry: FileEntry): string {
  if (entry.kind === 'directory') return 'Folder';
  const dot = entry.name.lastIndexOf('.');
  if (dot <= 0) return 'File';
  return entry.name.slice(dot + 1).toUpperCase();
}

/** Human group header for a group-by key (real data only). */
export function groupLabel(key: string): string {
  if (!key) return 'Other';
  return key;
}

/**
 * Group an already-sorted entry list by the chosen key. Returns pairs of
 * [header, entries] preserving the input order within each group.
 */
export function groupEntries(entries: FileEntry[], groupBy: GroupBy): { header: string; entries: FileEntry[] }[] {
  if (groupBy === 'none' || entries.length === 0) {
    return entries.length > 0 ? [{ header: '', entries }] : [];
  }
  const groups = new Map<string, FileEntry[]>();
  for (const e of entries) {
    let key = '';
    switch (groupBy) {
      case 'type':
        key = fileExtension(e);
        break;
      case 'extension':
        key = e.kind === 'directory' ? 'Folder' : e.name.includes('.') ? e.name.slice(e.name.lastIndexOf('.')).toLowerCase() : 'No extension';
        break;
      case 'size': {
        if (e.kind === 'directory') key = 'Folders';
        else if (e.size < 1024) key = 'Small (< 1 KB)';
        else if (e.size < 1024 * 1024) key = 'Medium (1 KB – 1 MB)';
        else if (e.size < 1024 ** 3) key = 'Large (1 MB – 1 GB)';
        else key = 'Huge (> 1 GB)';
        break;
      }
      case 'date': {
        const d = new Date(e.modified);
        const now = new Date();
        const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
        if (sameDay(d, now)) key = 'Today';
        else if (sameDay(d, new Date(now.getTime() - 86400000))) key = 'Yesterday';
        else if (d.getFullYear() === now.getFullYear()) key = d.toLocaleDateString(undefined, { month: 'long' });
        else key = String(d.getFullYear());
        break;
      }
      default:
        key = '';
    }
    const list = groups.get(key) ?? [];
    list.push(e);
    groups.set(key, list);
  }
  return [...groups.entries()].map(([header, list]) => ({ header, entries: list }));
}
