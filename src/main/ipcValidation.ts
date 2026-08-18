import type { AgentContext, AgentRequest, VisionInput } from '../shared/agentTypes';
import type { AppSettings, OperationResult, SearchOptions } from '../shared/types';
import type { AIProviderDefaults, AIProviderSaveInput } from '../shared/providerTypes';
import type { VaultChangePasswordRequest, VaultLockRequest, VaultSettings, VaultUnlockRequest } from '../shared/vaultTypes';

// ---------- IPC input sanity checks ----------
// The bridge types already constrain the renderer, but a compromised or buggy
// renderer can still send anything. Cheap type guards keep garbage out of the
// filesystem layer without changing the typed IPC architecture. Kept in a pure
// module (no Electron imports) so vitest can cover them directly.

export function invalidRequest(): OperationResult {
  return { ok: false, error: 'Invalid request.' };
}

export function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0;
}

/**
 * True for absolute Windows path shapes ("C:\\...", "C:/...", UNC "\\...").
 * Used where the renderer must hand us a real filesystem location — a drive
 * root is allowed ("C:") but a bare word never passes.
 */
export function isAbsoluteWindowsPath(v: unknown): v is string {
  return (
    typeof v === 'string' &&
    v.length > 0 &&
    (/^[a-z]:[\\/]/i.test(v) || /^[a-z]:$/i.test(v) || /^\\\\./.test(v))
  );
}

export function isPathList(v: unknown): v is string[] {
  return Array.isArray(v) && v.every(isNonEmptyString);
}

export function isConflictStrategy(v: unknown): v is 'keep-both' | 'replace' | 'skip' | 'cancel' {
  return v === 'keep-both' || v === 'replace' || v === 'skip' || v === 'cancel';
}

export function isSearchOptions(v: unknown): v is SearchOptions {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  // Note: rootDir may legitimately be '' (the shared contract documents
  // "empty string = home directory"), so it only needs to be a string.
  if (typeof o.rootDir !== 'string' || typeof o.query !== 'string') return false;
  // Multi-root searches: an array of non-empty absolute path strings.
  if (o.roots !== undefined) {
    if (!Array.isArray(o.roots) || !o.roots.every((r) => typeof r === 'string' && r.length > 0)) return false;
  }
  if (o.concurrency !== undefined && (typeof o.concurrency !== 'number' || !Number.isFinite(o.concurrency) || o.concurrency < 1)) {
    return false;
  }
  return true;
}

export function isAppSettings(v: unknown): v is AppSettings {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  // Validate fields by type where present; persistence merges with defaults,
  // so partial objects are acceptable as long as the fields are well-typed.
  if ('showPreviewPanel' in o && typeof o.showPreviewPanel !== 'boolean') return false;
  if ('startupLocation' in o && o.startupLocation !== 'home' && o.startupLocation !== 'last') return false;
  if ('confirmDelete' in o && typeof o.confirmDelete !== 'boolean') return false;
  if ('showHiddenFiles' in o && typeof o.showHiddenFiles !== 'boolean') return false;
  if ('showFileExtensions' in o && typeof o.showFileExtensions !== 'boolean') return false;
  if ('lastDirectory' in o && o.lastDirectory !== null && typeof o.lastDirectory !== 'string') return false;
  return true;
}

// ---------- Agent foundation guards ----------
// The renderer only ever sends AgentRequest/context/confirmation payloads;
// these guards keep malformed or oversized input out of the orchestrator.

export function isAgentContext(v: unknown): v is AgentContext {
  if (v === undefined || v === null) return true;
  if (typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  // Optional fields may be omitted OR explicitly `undefined` (the renderer's
  // context builder always includes the keys). Treat undefined as absent.
  if ('currentDir' in o && o.currentDir !== undefined && typeof o.currentDir !== 'string') return false;
  if ('selectedFiles' in o && o.selectedFiles !== undefined && !isPathList(o.selectedFiles)) return false;
  if ('selectedDrive' in o && o.selectedDrive !== undefined && typeof o.selectedDrive !== 'string') return false;
  if ('previousRequestText' in o && o.previousRequestText !== undefined && typeof o.previousRequestText !== 'string') {
    return false;
  }
  if ('previousScopeLabel' in o && o.previousScopeLabel !== undefined && typeof o.previousScopeLabel !== 'string') {
    return false;
  }
  // previousResults: real filesystem references only (path + name are required;
  // size/kind/modified are optional numbers/strings).
  if ('previousResults' in o && o.previousResults !== undefined) {
    if (!Array.isArray(o.previousResults)) return false;
    if (!o.previousResults.every((e) => {
      const entry = e as Record<string, unknown> | null;
      return (
        typeof entry === 'object' &&
        entry !== null &&
        typeof entry.path === 'string' &&
        entry.path.length > 0 &&
        typeof entry.name === 'string'
      );
    })) {
      return false;
    }
  }
  return true;
}

export function isAgentRequest(v: unknown): v is AgentRequest {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  if (typeof o.id !== 'string' || o.id.length === 0) return false;
  if (typeof o.text !== 'string' || o.text.length === 0 || o.text.length > 2000) return false;
  return isAgentContext(o.context);
}

export interface AgentConfirmationPayload {
  confirmationId: string;
  approved: boolean;
}

export function isAgentConfirmationPayload(v: unknown): v is AgentConfirmationPayload {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  return typeof o.confirmationId === 'string' && o.confirmationId.length > 0 && typeof o.approved === 'boolean';
}

export function isVisionInput(v: unknown): v is VisionInput {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  if (o.type !== 'screenshot' && o.type !== 'file_preview' && o.type !== 'folder_visualization' && o.type !== 'ui_state') {
    return false;
  }
  return 'data' in o;
}

// ---------- AI Provider guards ----------

export const AI_PROVIDER_IDS = ['ollama', 'openai', 'openai_compatible', 'gemini', 'anthropic', 'openrouter'] as const;

export function isAIProviderId(v: unknown): v is (typeof AI_PROVIDER_IDS)[number] {
  return typeof v === 'string' && (AI_PROVIDER_IDS as readonly string[]).includes(v);
}

export function isAISaveInput(v: unknown): v is AIProviderSaveInput {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  if (!isAIProviderId(o.providerId)) return false;
  if (o.baseUrl !== null && typeof o.baseUrl !== 'string') return false;
  if (typeof o.apiKey !== 'string' || o.apiKey.length > 4096) return false;
  if (o.model !== null && typeof o.model !== 'string') return false;
  if (o.refreshCapabilities !== undefined && typeof o.refreshCapabilities !== 'boolean') return false;
  return true;
}

export function isAIDefaults(v: unknown): v is AIProviderDefaults {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  for (const k of ['textModel', 'visionModel', 'agentModel']) {
    if (o[k] !== null && typeof o[k] !== 'string') return false;
  }
  return true;
}

export function isNonEmptyOrNullString(v: unknown): v is string | null {
  return v === null || (typeof v === 'string' && v.length > 0);
}

// ---------- Vault guards ----------

export function isVaultLockRequest(v: unknown): v is VaultLockRequest {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  // Absolute Windows paths only; empty lists rejected.
  if (!Array.isArray(o.paths) || o.paths.length === 0 || !o.paths.every(isAbsoluteWindowsPath)) return false;
  // The password is OPTIONAL: an authenticated session locks with the in-memory
  // key. The VaultStore itself enforces the per-state rule (create requires
  // >= 8 chars; an existing vault without a session requires the real password).
  if (o.password !== undefined && (typeof o.password !== 'string' || o.password.length > 512)) return false;
  if (typeof o.requireAuthAfterRestart !== 'boolean') return false;
  return true;
}

export function isVaultUnlockRequest(v: unknown): v is VaultUnlockRequest {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  if (o.ids !== undefined && (!Array.isArray(o.ids) || !o.ids.every((x) => typeof x === 'string'))) return false;
  if (o.password !== undefined && (typeof o.password !== 'string' || o.password.length > 512)) return false;
  return true;
}

export function isVaultChangePasswordRequest(v: unknown): v is VaultChangePasswordRequest {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  // Current password optional (first-use creation) but bounded when present.
  if (o.currentPassword !== undefined && (typeof o.currentPassword !== 'string' || o.currentPassword.length > 512)) return false;
  if (typeof o.newPassword !== 'string' || o.newPassword.length === 0 || o.newPassword.length > 512) return false;
  if (typeof o.confirmNewPassword !== 'string' || o.confirmNewPassword.length > 512) return false;
  return true;
}

export function isVaultSettingsInput(v: unknown): v is Partial<VaultSettings> {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  if (o.requireAuthAfterRestart !== undefined && typeof o.requireAuthAfterRestart !== 'boolean') return false;
  if (o.sessionTimeoutMinutes !== undefined && (typeof o.sessionTimeoutMinutes !== 'number' || !Number.isFinite(o.sessionTimeoutMinutes) || o.sessionTimeoutMinutes < 0)) {
    return false;
  }
  return true;
}
