import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { app } from 'electron';
import type { AppSettings, OperationResult } from '../shared/types';
import { ok, fail } from './fileOps';

const DEFAULT_SETTINGS: AppSettings = {
  showPreviewPanel: true,
  startupLocation: 'home',
  lastDirectory: null,
  confirmDelete: true
};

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
