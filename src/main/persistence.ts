import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { app } from 'electron';
import type { AppSettings, OperationResult } from '../shared/types';
import { ok, fail } from './fileOps';

const DEFAULT_SETTINGS: AppSettings = {
  showPreviewPanel: true,
  startupLocation: 'home',
  lastDirectory: null,
  confirmDelete: true,
  showHiddenFiles: false,
  showFileExtensions: true
};

// ---------------------------------------------------------------------------
// Storage history / trend foundation.
// Samples are recorded locally (never uploaded). With fewer than two samples
// the trend reports an honest insufficient-data state instead of predicting.
// ---------------------------------------------------------------------------

export interface StorageSample {
  timestamp: number;
  drives: { letter: string; capacity: number; used: number; free: number }[];
}

export interface StorageTrend {
  samples: number;
  /** Growth estimate in bytes/day, when computable from ≥2 samples. */
  growthPerDay: number | null;
  /** Estimated days until the drive is 5% free, when computable. */
  daysToLow: number | null;
  /** Honest reason when no prediction is available. */
  unavailableReason: string | null;
}

const MAX_STORAGE_SAMPLES = 90;

function storageHistoryPath(): string {
  return path.join(stateDir(), 'storage-history.json');
}

async function loadStorageHistory(): Promise<StorageSample[]> {
  const data = await readJson<unknown>(storageHistoryPath());
  if (!Array.isArray(data)) return [];
  return data.filter(
    (s): s is StorageSample =>
      typeof s === 'object' && s !== null && typeof (s as StorageSample).timestamp === 'number' && Array.isArray((s as StorageSample).drives)
  );
}

/** Record a local storage sample; keeps at most MAX_STORAGE_SAMPLES. */
export async function recordStorageSample(sample: StorageSample): Promise<OperationResult> {
  try {
    const history = await loadStorageHistory();
    // Deduplicate near-identical timestamps (app restarts in the same minute).
    const last = history[history.length - 1];
    if (last && Math.abs(last.timestamp - sample.timestamp) < 60_000) {
      history[history.length - 1] = sample;
    } else {
      history.push(sample);
    }
    const trimmed = history.slice(-MAX_STORAGE_SAMPLES);
    await writeJson(storageHistoryPath(), trimmed);
    return ok();
  } catch (err) {
    return fail(err);
  }
}

/**
 * Compute a storage trend from the recorded history. Never fabricates:
 * with fewer than two samples it reports that a prediction is unavailable.
 */
export async function storageTrend(): Promise<OperationResult<StorageTrend>> {
  try {
    const history = await loadStorageHistory();
    if (history.length < 2) {
      return ok({
        samples: history.length,
        growthPerDay: null,
        daysToLow: null,
        unavailableReason:
          history.length === 0
            ? 'No historical measurements yet — record at least two to enable prediction.'
            : 'Not enough historical measurements — record at least two to enable prediction.'
      });
    }
    // Use the drive with the most samples; fit used-bytes over time linearly.
    const byLetter = new Map<string, { t: number; used: number; capacity: number }[]>();
    for (const s of history) {
      for (const d of s.drives) {
        const list = byLetter.get(d.letter) ?? [];
        list.push({ t: s.timestamp, used: d.used, capacity: d.capacity });
        byLetter.set(d.letter, list);
      }
    }
    let best: { letter: string; growth: number; daysToLow: number | null } | null = null;
    for (const [letter, pts] of byLetter) {
      if (pts.length < 2) continue;
      pts.sort((a, b) => a.t - b.t);
      const first = pts[0];
      const lastPt = pts[pts.length - 1];
      const dt = (lastPt.t - first.t) / (24 * 60 * 60 * 1000);
      if (dt <= 0) continue;
      const growth = (lastPt.used - first.used) / dt; // bytes/day (may be negative)
      let daysToLow: number | null = null;
      const capacity = lastPt.capacity;
      if (capacity > 0 && growth > 0) {
        const lowThreshold = capacity * 0.95; // 5% free
        const remaining = lowThreshold - lastPt.used;
        daysToLow = remaining > 0 ? Math.ceil(remaining / growth) : 0;
      }
      if (!best || Math.abs(growth) > Math.abs(best.growth)) {
        best = { letter, growth, daysToLow };
      }
    }
    if (!best) {
      return ok({
        samples: history.length,
        growthPerDay: null,
        daysToLow: null,
        unavailableReason: 'Not enough consistent historical measurements for any drive.'
      });
    }
    return ok({
      samples: history.length,
      growthPerDay: best.growth,
      daysToLow: best.daysToLow,
      unavailableReason: null
    });
  } catch (err) {
    return fail(err);
  }
}

function stateDir(): string {
  return app.getPath('userData');
}

function favoritesPath(): string {
  return path.join(stateDir(), 'favorites.json');
}

function settingsPath(): string {
  return path.join(stateDir(), 'settings.json');
}

async function readJson<T>(file: string): Promise<T | null> {
  try {
    const raw = await fsp.readFile(file, 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

async function writeJson(file: string, value: unknown): Promise<void> {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, JSON.stringify(value, null, 2), 'utf8');
}

export async function loadFavorites(): Promise<OperationResult<string[]>> {
  try {
    const data = await readJson<unknown>(favoritesPath());
    if (!Array.isArray(data)) return ok([]);
    const favs = data.filter((p): p is string => typeof p === 'string');
    return ok(favs);
  } catch (err) {
    return fail(err);
  }
}

export async function saveFavorites(favorites: string[]): Promise<OperationResult> {
  try {
    const clean = favorites.filter((p) => typeof p === 'string' && p.length > 0);
    await writeJson(favoritesPath(), clean);
    return ok();
  } catch (err) {
    return fail(err);
  }
}

export async function loadSettings(): Promise<OperationResult<AppSettings>> {
  try {
    const data = await readJson<Partial<AppSettings>>(settingsPath());
    if (!data) return ok(DEFAULT_SETTINGS);
    return ok({ ...DEFAULT_SETTINGS, ...data });
  } catch (err) {
    return fail(err);
  }
}

export async function saveSettings(settings: AppSettings): Promise<OperationResult> {
  try {
    const merged: AppSettings = { ...DEFAULT_SETTINGS, ...settings };
    await writeJson(settingsPath(), merged);
    return ok();
  } catch (err) {
    return fail(err);
  }
}
