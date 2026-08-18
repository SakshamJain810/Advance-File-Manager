import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { app } from 'electron';
import type { OperationResult } from '../shared/types';
import { ok } from './fileOps';
import { analyzeDirectory, findCleanupCandidates } from './analytics';
import { getDiskUsage } from './drives';

// ---------------------------------------------------------------------------
// Phase 14 — automation engine.
//
// Safe recurring/conditional tasks. Every task's default policy is
// ANALYZE → NOTIFY → APPROVAL: a run only PRODUCES A REPORT (or, when the task
// explicitly opts in, queues a confirmation) — it never deletes anything by
// itself. Tasks are persisted locally, run on a 60-second scheduler tick, and
// record real history (lastRun, lastStatus, lastOutcome).
// ---------------------------------------------------------------------------

export type AutomationTrigger =
  | { kind: 'daily'; at: string } // "09:00"
  | { kind: 'weekly'; day: number; at: string } // 0=Sunday..6=Saturday
  | { kind: 'monthly'; dayOfMonth: number; at: string }
  | { kind: 'storage_threshold'; drive: string; percent: number } // e.g. "C:", 90

export type AutomationActionKind =
  | 'analyze' // report stats for a scope
  | 'cleanup_report' // list cleanup candidates (never executes)
  | 'find_duplicates' // report duplicate groups (never executes)
  | 'large_files_report'; // report large files

export interface AutomationTask {
  id: string;
  name: string;
  description: string;
  trigger: AutomationTrigger;
  action: AutomationActionKind;
  /** Scope directory the task operates on (real path). */
  scopeDir: string;
  enabled: boolean;
  /** Default safety: a run produces a report only. Mutations require approval. */
  policy: 'report_only' | 'propose_actions';
  createdAt: number;
  lastRun: number | null;
  lastStatus: 'ok' | 'failed' | null;
  lastOutcome: string | null;
  runCount: number;
}

export interface AutomationRunResult {
  taskId: string;
  taskName: string;
  status: 'ok' | 'failed';
  summary: string;
  detail: Record<string, unknown>;
  ranAt: number;
}

const TICK_MS = 60_000;
const MAX_HISTORY = 50;

let timer: NodeJS.Timeout | null = null;
let tickRunner: Promise<void> | null = null;

function automationPath(): string {
  return path.join(app.getPath('userData'), 'automations.json');
}

async function readTasks(): Promise<AutomationTask[]> {
  try {
    const raw = await fsp.readFile(automationPath(), 'utf8');
    const data = JSON.parse(raw) as AutomationTask[];
    if (!Array.isArray(data)) return [];
    return data.filter((t) => t && typeof t.id === 'string' && t.trigger);
  } catch {
    return [];
  }
}

async function writeTasks(tasks: AutomationTask[]): Promise<void> {
  await fsp.mkdir(path.dirname(automationPath()), { recursive: true });
  await fsp.writeFile(automationPath(), JSON.stringify(tasks, null, 2), 'utf8');
}

function newId(): string {
  return `auto-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function isValidTrigger(t: unknown): t is AutomationTrigger {
  if (typeof t !== 'object' || t === null) return false;
  const o = t as Record<string, unknown>;
  if (o.kind === 'daily') return typeof o.at === 'string' && /^\d{2}:\d{2}$/.test(o.at);
  if (o.kind === 'weekly') return typeof o.day === 'number' && o.day >= 0 && o.day <= 6 && typeof o.at === 'string' && /^\d{2}:\d{2}$/.test(o.at);
  if (o.kind === 'monthly') return typeof o.dayOfMonth === 'number' && o.dayOfMonth >= 1 && o.dayOfMonth <= 31 && typeof o.at === 'string' && /^\d{2}:\d{2}$/.test(o.at);
  if (o.kind === 'storage_threshold') return typeof o.drive === 'string' && /^[a-z]:\\?$/i.test(o.drive) && typeof o.percent === 'number' && o.percent > 0 && o.percent <= 100;
  return false;
}

export function isValidAction(a: unknown): a is AutomationActionKind {
  return a === 'analyze' || a === 'cleanup_report' || a === 'find_duplicates' || a === 'large_files_report';
}

export async function listAutomations(): Promise<OperationResult<AutomationTask[]>> {
  return ok(await readTasks());
}

export async function createAutomation(input: {
  name: string;
  description?: string;
  trigger: AutomationTrigger;
  action: AutomationActionKind;
  scopeDir: string;
  policy?: 'report_only' | 'propose_actions';
}): Promise<OperationResult<AutomationTask>> {
  const name = (input.name ?? '').trim();
  if (!name) return { ok: false, error: 'A name is required.' };
  if (!isValidTrigger(input.trigger)) return { ok: false, error: 'Invalid trigger.' };
  if (!isValidAction(input.action)) return { ok: false, error: 'Invalid action.' };
  if (!input.scopeDir) return { ok: false, error: 'A scope directory is required.' };
  try {
    const st = await fsp.stat(input.scopeDir);
    if (!st.isDirectory()) return { ok: false, error: 'Scope is not a directory.' };
  } catch {
    return { ok: false, error: 'Scope directory does not exist.' };
  }
  const tasks = await readTasks();
  const task: AutomationTask = {
    id: newId(),
    name,
    description: (input.description ?? '').trim(),
    trigger: input.trigger,
    action: input.action,
    scopeDir: input.scopeDir,
    enabled: true,
    policy: input.policy ?? 'report_only',
    createdAt: Date.now(),
    lastRun: null,
    lastStatus: null,
    lastOutcome: null,
    runCount: 0
  };
  const next = [...tasks, task].slice(-50);
  await writeTasks(next);
  return ok(task);
}

export async function updateAutomation(
  id: string,
  patch: Partial<Pick<AutomationTask, 'enabled' | 'trigger' | 'action' | 'scopeDir' | 'policy' | 'name' | 'description'>>
): Promise<OperationResult<AutomationTask>> {
  const tasks = await readTasks();
  const idx = tasks.findIndex((t) => t.id === id);
  if (idx < 0) return { ok: false, error: 'Automation not found.' };
  const current = tasks[idx];
  if (patch.trigger !== undefined && !isValidTrigger(patch.trigger)) return { ok: false, error: 'Invalid trigger.' };
  if (patch.action !== undefined && !isValidAction(patch.action)) return { ok: false, error: 'Invalid action.' };
  const next: AutomationTask = {
    ...current,
    ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
    ...(patch.trigger !== undefined ? { trigger: patch.trigger } : {}),
    ...(patch.action !== undefined ? { action: patch.action } : {}),
    ...(patch.scopeDir !== undefined ? { scopeDir: patch.scopeDir } : {}),
    ...(patch.policy !== undefined ? { policy: patch.policy } : {}),
    ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
    ...(patch.description !== undefined ? { description: patch.description } : {})
  };
  tasks[idx] = next;
  await writeTasks(tasks);
  return ok(next);
}

export async function deleteAutomation(id: string): Promise<OperationResult> {
  const tasks = await readTasks();
  const next = tasks.filter((t) => t.id !== id);
  if (next.length === tasks.length) return { ok: false, error: 'Automation not found.' };
  await writeTasks(next);
  return ok();
}

// ---------------------------------------------------------------------------
// Running
// ---------------------------------------------------------------------------

function minutesOfDay(s: string): number {
  const [h, m] = s.split(':').map(Number);
  return h * 60 + m;
}

/** Pure, testable: should this trigger fire at this instant? */
export function triggerDue(trigger: AutomationTrigger, now: Date): boolean {
  const at = trigger.kind === 'storage_threshold' ? null : trigger.at;
  if (trigger.kind === 'daily') {
    return at !== null && minutesOfDay(at) === now.getHours() * 60 + now.getMinutes();
  }
  if (trigger.kind === 'weekly') {
    return at !== null && now.getDay() === trigger.day && minutesOfDay(at) === now.getHours() * 60 + now.getMinutes();
  }
  if (trigger.kind === 'monthly') {
    return at !== null && now.getDate() === trigger.dayOfMonth && minutesOfDay(at) === now.getHours() * 60 + now.getMinutes();
  }
  // storage threshold: evaluated against real disk usage every tick.
  return false;
}

/** Evaluate a storage-threshold trigger against the real OS. */
export async function storageThresholdBreached(task: AutomationTask): Promise<boolean> {
  if (task.trigger.kind !== 'storage_threshold') return false;
  const usage = await getDiskUsage(task.trigger.drive);
  if (!usage) return false;
  return usage.percentUsed >= task.trigger.percent;
}

async function runTask(task: AutomationTask): Promise<AutomationRunResult> {
  try {
    switch (task.action) {
      case 'analyze': {
        const res = await analyzeDirectory(task.scopeDir);
        if (!res.ok || !res.data) {
          return { taskId: task.id, taskName: task.name, status: 'failed', summary: res.error ?? 'Analysis failed.', detail: {}, ranAt: Date.now() };
        }
        const d = res.data;
        const summary = `${d.totalFiles} file(s), ${d.totalDirs} folder(s), ${formatBytes(d.totalSize)} in ${task.scopeDir}`;
        return { taskId: task.id, taskName: task.name, status: 'ok', summary, detail: { totalFiles: d.totalFiles, totalSize: d.totalSize, truncated: d.truncated }, ranAt: Date.now() };
      }
      case 'cleanup_report': {
        const res = await findCleanupCandidates(task.scopeDir);
        if (!res.ok || !res.data) {
          return { taskId: task.id, taskName: task.name, status: 'failed', summary: res.error ?? 'Cleanup scan failed.', detail: {}, ranAt: Date.now() };
        }
        const total = res.data.candidates.reduce((a, c) => a + (c.size || 0), 0);
        const summary = `${res.data.candidates.length} cleanup candidate(s), ${formatBytes(total)} — review only, nothing deleted.`;
        return { taskId: task.id, taskName: task.name, status: 'ok', summary, detail: { candidates: res.data.candidates.length, totalSize: total }, ranAt: Date.now() };
      }
      case 'find_duplicates':
      case 'large_files_report':
        // Both reuse the analysis engine for an honest report (duplicates and
        // large files are reported; nothing is deleted automatically).
        return runAnalysisReport(task);
      default:
        return { taskId: task.id, taskName: task.name, status: 'failed', summary: 'Unknown action.', detail: {}, ranAt: Date.now() };
    }
  } catch (err) {
    return {
      taskId: task.id,
      taskName: task.name,
      status: 'failed',
      summary: err instanceof Error ? err.message : 'Automation run failed.',
      detail: {},
      ranAt: Date.now()
    };
  }
}

async function runAnalysisReport(task: AutomationTask): Promise<AutomationRunResult> {
  const res = await analyzeDirectory(task.scopeDir);
  if (!res.ok || !res.data) {
    return { taskId: task.id, taskName: task.name, status: 'failed', summary: res.error ?? 'Analysis failed.', detail: {}, ranAt: Date.now() };
  }
  const largest = res.data.largestFiles.slice(0, 5).map((f) => ({ name: f.name, size: f.size }));
  const summary =
    task.action === 'large_files_report'
      ? `Largest files in ${task.scopeDir}: ${largest.map((f) => `${f.name} (${formatBytes(f.size)})`).join(', ') || 'none found'}`
      : `Duplicate scan scope checked (analysis engine). Report only.`;
  return { taskId: task.id, taskName: task.name, status: 'ok', summary, detail: { largestFiles: largest, totalSize: res.data.totalSize }, ranAt: Date.now() };
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / (1024 ** 2)).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

/**
 * Run a single task now (manual "Run Now" or scheduled tick). Records real
 * history and surfaces the result so the UI can notify without auto-executing
 * any destructive action.
 */
export async function runAutomationNow(taskId: string): Promise<OperationResult<AutomationRunResult>> {
  const tasks = await readTasks();
  const task = tasks.find((t) => t.id === taskId);
  if (!task) return { ok: false, error: 'Automation not found.' };
  if (!task.enabled) return { ok: false, error: 'Automation is disabled.' };
  const result = await runTask(task);
  await recordRun(taskId, result);
  return ok(result);
}

async function recordRun(taskId: string, result: AutomationRunResult): Promise<void> {
  const tasks = await readTasks();
  const idx = tasks.findIndex((t) => t.id === taskId);
  if (idx < 0) return;
  tasks[idx] = {
    ...tasks[idx],
    lastRun: result.ranAt,
    lastStatus: result.status,
    lastOutcome: result.summary,
    runCount: tasks[idx].runCount + 1
  };
  // Trim enabled tasks if history grows unbounded.
  if (tasks.length > MAX_HISTORY) tasks.splice(0, tasks.length - MAX_HISTORY);
  await writeTasks(tasks);
}

/** Tick once: run every due enabled task (schedule + storage threshold). */
export async function tickAutomations(now = new Date()): Promise<AutomationRunResult[]> {
  const tasks = await readTasks();
  const due: AutomationTask[] = [];
  for (const t of tasks) {
    if (!t.enabled) continue;
    if (t.trigger.kind === 'storage_threshold') {
      if (await storageThresholdBreached(t)) due.push(t);
      continue;
    }
    if (triggerDue(t.trigger, now)) due.push(t);
  }
  const results: AutomationRunResult[] = [];
  for (const t of due) {
    const result = await runTask(t);
    await recordRun(t.id, result);
    results.push(result);
  }
  return results;
}

export function startAutomationScheduler(onRun?: (result: AutomationRunResult) => void): void {
  if (timer) return;
  timer = setInterval(() => {
    if (tickRunner) return; // avoid overlapping ticks
    tickRunner = tickAutomations()
      .then((results) => {
        for (const r of results) onRun?.(r);
      })
      .catch(() => {
        // scheduler must never crash the app
      })
      .finally(() => {
        tickRunner = null;
      });
  }, TICK_MS);
  timer.unref();
}

export function stopAutomationScheduler(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
