import type { AgentContext, AgentRequest, VisionInput } from '../shared/agentTypes';
import type { AppSettings, OperationResult, SearchOptions } from '../shared/types';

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

export function isPathList(v: unknown): v is string[] {
  return Array.isArray(v) && v.every(isNonEmptyString);
}

export function isSearchOptions(v: unknown): v is SearchOptions {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  // Note: rootDir may legitimately be '' (the shared contract documents
  // "empty string = home directory"), so it only needs to be a string.
  return typeof o.rootDir === 'string' && typeof o.query === 'string';
}

export function isAppSettings(v: unknown): v is AppSettings {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  // Validate fields by type where present; persistence merges with defaults,
  // so partial objects are acceptable as long as the fields are well-typed.
  if ('showPreviewPanel' in o && typeof o.showPreviewPanel !== 'boolean') return false;
  if ('startupLocation' in o && o.startupLocation !== 'home' && o.startupLocation !== 'last') return false;
  if ('confirmDelete' in o && typeof o.confirmDelete !== 'boolean') return false;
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
