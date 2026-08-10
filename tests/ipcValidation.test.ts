import { describe, it, expect } from 'vitest';
import {
  invalidRequest,
  isNonEmptyString,
  isPathList,
  isSearchOptions,
  isAppSettings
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
