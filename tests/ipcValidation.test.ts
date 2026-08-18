import { describe, it, expect } from 'vitest';
import {
  invalidRequest,
  isNonEmptyString,
  isPathList,
  isSearchOptions,
  isAppSettings,
  isAgentContext,
  isAgentRequest,
  isAgentConfirmationPayload,
  isVisionInput
} from '../src/main/ipcValidation';

describe('invalidRequest', () => {
  it('returns a failed operation result', () => {
    expect(invalidRequest()).toEqual({ ok: false, error: 'Invalid request.' });
  });
});

describe('isNonEmptyString', () => {
  it('accepts non-empty strings', () => {
    expect(isNonEmptyString('C:\\Users')).toBe(true);
    expect(isNonEmptyString('a')).toBe(true);
    // Whitespace-only is still a valid string payload; deeper validation lives
    // in the filesystem layer (fileOps).
    expect(isNonEmptyString('   ')).toBe(true);
  });

  it('rejects empty strings and non-strings', () => {
    expect(isNonEmptyString('')).toBe(false);
    expect(isNonEmptyString(42)).toBe(false);
    expect(isNonEmptyString(null)).toBe(false);
    expect(isNonEmptyString(undefined)).toBe(false);
    expect(isNonEmptyString(['a'])).toBe(false);
    expect(isNonEmptyString({})).toBe(false);
  });
});

describe('isPathList', () => {
  it('accepts arrays of non-empty strings', () => {
    expect(isPathList(['a.txt', 'b.txt'])).toBe(true);
    expect(isPathList([])).toBe(true);
  });

  it('rejects non-arrays and arrays with invalid entries', () => {
    expect(isPathList('a.txt')).toBe(false);
    expect(isPathList(['a.txt', 42])).toBe(false);
    expect(isPathList(['a.txt', null])).toBe(false);
    expect(isPathList(['a.txt', ''])).toBe(false);
    expect(isPathList(null)).toBe(false);
    expect(isPathList({ 0: 'a' })).toBe(false);
  });
});

describe('isSearchOptions', () => {
  it('accepts valid search options', () => {
    expect(isSearchOptions({ rootDir: 'C:\\', query: 'report' })).toBe(true);
    // Empty rootDir = home directory, per the shared contract.
    expect(isSearchOptions({ rootDir: '', query: 'x' })).toBe(true);
  });

  it('rejects malformed options', () => {
    expect(isSearchOptions(null)).toBe(false);
    expect(isSearchOptions('search')).toBe(false);
    expect(isSearchOptions({ rootDir: 42, query: 'x' })).toBe(false);
    expect(isSearchOptions({ rootDir: 'C:\\' })).toBe(false); // missing query
    expect(isSearchOptions({ query: 'x' })).toBe(false); // missing rootDir
    expect(isSearchOptions({ rootDir: 'C:\\', query: null })).toBe(false);
  });

  it('accepts multi-root searches with bounded concurrency', () => {
    expect(isSearchOptions({ rootDir: 'C:\\', query: 'x', roots: ['C:\\', 'D:\\', 'C:\\Users\\me\\OneDrive'], concurrency: 8 })).toBe(true);
    expect(isSearchOptions({ rootDir: '', query: 'x', roots: ['C:\\'] })).toBe(true);
  });

  it('rejects malformed roots / concurrency', () => {
    expect(isSearchOptions({ rootDir: 'C:\\', query: 'x', roots: ['', 'D:\\'] })).toBe(false); // empty root
    expect(isSearchOptions({ rootDir: 'C:\\', query: 'x', roots: 'C:\\' })).toBe(false); // not an array
    expect(isSearchOptions({ rootDir: 'C:\\', query: 'x', roots: [42] })).toBe(false);
    expect(isSearchOptions({ rootDir: 'C:\\', query: 'x', concurrency: 0 })).toBe(false);
    expect(isSearchOptions({ rootDir: 'C:\\', query: 'x', concurrency: -3 })).toBe(false);
    expect(isSearchOptions({ rootDir: 'C:\\', query: 'x', concurrency: 'high' })).toBe(false);
  });
});

describe('isAppSettings', () => {
  it('accepts full valid settings', () => {
    expect(
      isAppSettings({
        showPreviewPanel: true,
        startupLocation: 'last',
        confirmDelete: false,
        lastDirectory: 'C:\\Users'
      })
    ).toBe(true);
  });

  it('accepts partial settings (persistence merges with defaults)', () => {
    expect(isAppSettings({})).toBe(true);
    expect(isAppSettings({ confirmDelete: false })).toBe(true);
  });

  it('accepts a null lastDirectory', () => {
    expect(isAppSettings({ lastDirectory: null })).toBe(true);
  });

  it('rejects malformed settings', () => {
    expect(isAppSettings(null)).toBe(false);
    expect(isAppSettings('settings')).toBe(false);
    expect(isAppSettings({ showPreviewPanel: 'yes' })).toBe(false);
    expect(isAppSettings({ startupLocation: 'start' })).toBe(false);
    expect(isAppSettings({ confirmDelete: 1 })).toBe(false);
    expect(isAppSettings({ lastDirectory: 42 })).toBe(false);
  });
});

describe('isAgentContext', () => {
  it('accepts empty / missing context', () => {
    expect(isAgentContext(undefined)).toBe(true);
    expect(isAgentContext({})).toBe(true);
  });

  it('treats explicitly-undefined optional keys as absent (renderer builder shape)', () => {
    // The renderer's buildContext() always includes these keys; when there is
    // no active tab/selection they are `undefined`. This must not be rejected.
    expect(isAgentContext({ currentDir: undefined, selectedFiles: undefined, selectedDrive: undefined })).toBe(true);
    expect(isAgentContext({ currentDir: 'C:\\Users', selectedFiles: undefined })).toBe(true);
  });

  it('accepts a well-typed context', () => {
    expect(
      isAgentContext({ currentDir: 'C:\\Users', selectedFiles: ['C:\\a.txt'], selectedDrive: 'C:\\' })
    ).toBe(true);
  });

  it('rejects malformed context', () => {
    expect(isAgentContext('x')).toBe(false);
    expect(isAgentContext({ currentDir: 42 })).toBe(false);
    expect(isAgentContext({ selectedFiles: ['ok', 7] })).toBe(false);
    expect(isAgentContext({ selectedDrive: 42 })).toBe(false);
  });
});

describe('isAgentRequest', () => {
  it('accepts a valid request', () => {
    expect(isAgentRequest({ id: 'r1', text: 'find pdfs' })).toBe(true);
    expect(isAgentRequest({ id: 'r1', text: 'find pdfs', context: { currentDir: 'C:\\' } })).toBe(true);
  });

  it('rejects invalid requests', () => {
    expect(isAgentRequest(null)).toBe(false);
    expect(isAgentRequest('request')).toBe(false);
    expect(isAgentRequest({ text: 'no id' })).toBe(false);
    expect(isAgentRequest({ id: 'r1' })).toBe(false);
    expect(isAgentRequest({ id: '', text: 'x' })).toBe(false);
    expect(isAgentRequest({ id: 'r1', text: '' })).toBe(false);
    expect(isAgentRequest({ id: 'r1', text: 'x'.repeat(2001) })).toBe(false);
    expect(isAgentRequest({ id: 'r1', text: 'x', context: { selectedFiles: 'not-array' } })).toBe(false);
  });
});

describe('isAgentConfirmationPayload', () => {
  it('accepts a valid payload', () => {
    expect(isAgentConfirmationPayload({ confirmationId: 'c1', approved: true })).toBe(true);
    expect(isAgentConfirmationPayload({ confirmationId: 'c1', approved: false })).toBe(true);
  });

  it('rejects malformed payloads', () => {
    expect(isAgentConfirmationPayload(null)).toBe(false);
    expect(isAgentConfirmationPayload({ confirmationId: '', approved: true })).toBe(false);
    expect(isAgentConfirmationPayload({ confirmationId: 'c1' })).toBe(false);
    expect(isAgentConfirmationPayload({ confirmationId: 'c1', approved: 'yes' })).toBe(false);
  });
});

describe('isVisionInput', () => {
  it('accepts valid vision inputs', () => {
    expect(isVisionInput({ type: 'screenshot', data: {} })).toBe(true);
    expect(isVisionInput({ type: 'file_preview', data: null })).toBe(true);
  });

  it('rejects malformed vision inputs', () => {
    expect(isVisionInput(null)).toBe(false);
    expect(isVisionInput({ type: 'video', data: {} })).toBe(false);
    expect(isVisionInput({ type: 'screenshot' })).toBe(false);
  });
});
