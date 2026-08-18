import { describe, it, expect } from 'vitest';
import { parseOneDriveListing } from '../src/main/oneDrive';

// ---------------------------------------------------------------------------
// OneDrive discovery — pure parser regression tests. No hardcoded username or
// path: the parser only ever maps REAL entries reported by the OS and drops
// anything that is not an absolute path or is a duplicate.
// ---------------------------------------------------------------------------

function listing(entries: unknown[]): string {
  return JSON.stringify(entries);
}

describe('parseOneDriveListing — discovered roots', () => {
  it('returns a real personal OneDrive root with its actual path', () => {
    const out = parseOneDriveListing(listing([{ Name: '', Path: 'C:\\Users\\alex\\OneDrive', AccountType: 0 }]));
    expect(out).toHaveLength(1);
    expect(out[0].name).toBe('OneDrive');
    expect(out[0].path).toBe('C:\\Users\\alex\\OneDrive');
  });

  it('labels a work/school root with a real display name', () => {
    const out = parseOneDriveListing(
      listing([{ Name: 'acme.onmicrosoft.com', Path: 'D:\\OneDrive - Acme', AccountType: 1 }])
    );
    expect(out).toHaveLength(1);
    expect(out[0].name).toBe('OneDrive – acme.onmicrosoft.com');
    expect(out[0].path).toBe('D:\\OneDrive - Acme');
  });

  it('labels a work/school root without a display name as OneDrive – Organization', () => {
    const out = parseOneDriveListing(listing([{ Name: '', Path: 'C:\\Users\\bob\\OneDrive - Org', AccountType: 1 }]));
    expect(out).toHaveLength(1);
    expect(out[0].name).toBe('OneDrive – Organization');
  });

  it('keeps multiple distinct roots (personal + organization) separate', () => {
    const out = parseOneDriveListing(
      listing([
        { Name: '', Path: 'C:\\Users\\alex\\OneDrive', AccountType: 0 },
        { Name: 'acme.onmicrosoft.com', Path: 'C:\\Users\\alex\\OneDrive - Acme', AccountType: 1 }
      ])
    );
    expect(out).toHaveLength(2);
    expect(out.map((r) => r.name)).toEqual(['OneDrive', 'OneDrive – acme.onmicrosoft.com']);
  });

  it('deduplicates the same real root reported twice (case-insensitive)', () => {
    const out = parseOneDriveListing(
      listing([
        { Name: '', Path: 'C:\\Users\\alex\\OneDrive', AccountType: 0 },
        { Name: 'OneDrive', Path: 'c:\\users\\alex\\onedrive', AccountType: 0 }
      ])
    );
    expect(out).toHaveLength(1);
  });

  // Regression: PowerShell's ConvertTo-Json serializes a SINGLE-element $out
  // as a bare object, not an array (classic one-vs-many quirk). The parser
  // must coerce that form so a single discovered root (eg the env-var
  // fallback) is never silently dropped — this was the actual bug behind
  // "OneDrive missing from navigation" on single-root machines.
  it('accepts a single root serialized as a bare object (not an array)', () => {
    const single = JSON.stringify({ Name: 'sakshamj810@gmail.com', Path: 'C:\\Users\\alex\\OneDrive', AccountType: 0 });
    const out = parseOneDriveListing(single);
    expect(out).toHaveLength(1);
    expect(out[0].name).toBe('sakshamj810@gmail.com');
    expect(out[0].path).toBe('C:\\Users\\alex\\OneDrive');
  });

  it('accepts a single work/school root serialized as a bare object', () => {
    const single = JSON.stringify({ Name: 'contoso.onmicrosoft.com', Path: 'C:\\Users\\alex\\OneDrive - Contoso', AccountType: 1 });
    const out = parseOneDriveListing(single);
    expect(out).toHaveLength(1);
    expect(out[0].name).toBe('OneDrive – contoso.onmicrosoft.com');
  });

  it('still accepts the array form with exactly one root', () => {
    const out = parseOneDriveListing(listing([{ Name: '', Path: 'C:\\Users\\alex\\OneDrive', AccountType: 0 }]));
    expect(out).toHaveLength(1);
  });
});

describe('parseOneDriveListing — never fabricated', () => {
  it('empty output → empty list (OneDrive not installed)', () => {
    expect(parseOneDriveListing('')).toEqual([]);
    expect(parseOneDriveListing('[]')).toEqual([]);
  });

  it('non-JSON / malformed output → empty list', () => {
    expect(parseOneDriveListing('garbage')).toEqual([]);
    expect(parseOneDriveListing('null')).toEqual([]);
  });

  it('drops non-absolute or empty paths (never a fake root)', () => {
    const out = parseOneDriveListing(
      listing([
        { Name: '', Path: 'OneDrive', AccountType: 0 },
        { Name: '', Path: '', AccountType: 0 },
        { Name: 'not-a-path', Path: 'relative/path', AccountType: 1 }
      ])
    );
    expect(out).toEqual([]);
  });

  it('never contains a hardcoded username or path', () => {
    const out = parseOneDriveListing(listing([{ Name: '', Path: 'C:\\Users\\whoever\\OneDrive', AccountType: 0 }]));
    // The parser adds no path of its own — the only path is what the OS reported.
    expect(out[0].path).toBe('C:\\Users\\whoever\\OneDrive');
    // Sanity: the module has no hardcoded "C:\\Users\\<username>\\OneDrive" fallback.
    const src = require('node:fs').readFileSync(require.resolve('../src/main/oneDrive.ts'), 'utf8');
    expect(src).not.toMatch(/Users\\\\[a-z]+\\\\OneDrive/i);
    expect(src).toMatch(/no hardcoded/i);
  });
});
