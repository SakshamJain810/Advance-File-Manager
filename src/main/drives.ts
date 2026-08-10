import { promises as fsp } from 'node:fs';
import type { DiskUsage, DriveInfo } from '../shared/agentTypes';

// ---------------------------------------------------------------------------
// Multi-drive / "This PC" foundation.
// Discovers drive letters, resolves real disk usage via statfs (Node 20+),
// and reports unavailable drives gracefully instead of throwing.
// ---------------------------------------------------------------------------

function probeDrive(letter: string): Promise<DriveInfo> {
  const path = `${letter}:\\`;
  return fsp
    .statfs(path)
    .then((s) => {
      const capacity = Number(s.blocks) * Number(s.bsize);
      const free = Number(s.bavail) * Number(s.bsize);
      return {
        letter,
        path,
        label: `${letter}:`,
        available: true,
        capacity,
        free,
        used: Math.max(0, capacity - free),
        kind: 'unknown' as const
      };
    })
    .catch(() => ({ letter, path, label: `${letter}:`, available: false, kind: 'unknown' as const }));
}

export async function getDrives(): Promise<DriveInfo[]> {
  const letters: string[] = [];
  for (let c = 65; c <= 90; c += 1) letters.push(String.fromCharCode(c));
  const results = await Promise.all(letters.map(probeDrive));
  // Keep available drives first, then unavailable ones; cap at 26 letters.
  return results.sort((a, b) => Number(b.available) - Number(a.available));
}

/** Disk usage for any path (drive root or folder) via statfs. */
export async function getDiskUsage(p: string): Promise<DiskUsage | null> {
  try {
    const s = await fsp.statfs(p);
    const capacity = Number(s.blocks) * Number(s.bsize);
    const free = Number(s.bavail) * Number(s.bsize);
    const used = Math.max(0, capacity - free);
    return {
      path: p,
      capacity,
      used,
      free,
      percentUsed: capacity > 0 ? Math.round((used / capacity) * 1000) / 10 : 0
    };
  } catch {
    return null;
  }
}

/** Convenience: drive info for a single letter ("C" -> "C:\\"). */
export async function getDriveByLetter(letter: string): Promise<DriveInfo> {
  return probeDrive(letter.toUpperCase());
}
