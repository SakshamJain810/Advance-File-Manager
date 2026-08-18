import { describe, it, expect } from 'vitest';
import { parseIntent } from '../src/main/agent/intent';

function ctx(): { currentDir: string; selectedFiles: string[] } {
  return { currentDir: 'C:\\Users\\tester\\Documents', selectedFiles: [] };
}

describe('Phase 8 — content search intent', () => {
  it('"Find PDFs mentioning Kubernetes." → content_search with ext + phrase', () => {
    const i = parseIntent('Find PDFs mentioning Kubernetes.', ctx());
    expect(i.kind).toBe('content_search');
    expect(i.criteria?.ext).toBe('pdf');
    expect((i.criteria?.query ?? '').toLowerCase()).toContain('kubernetes');
  });

  it('"Search for files that mention database migration." → content_search', () => {
    const i = parseIntent('Search for files that mention database migration.', ctx());
    expect(i.kind).toBe('content_search');
    expect((i.criteria?.query ?? '').toLowerCase()).toContain('database migration');
  });

  it('"Find documents about database migration." → content_search', () => {
    const i = parseIntent('Find documents about database migration.', ctx());
    expect(i.kind).toBe('content_search');
    expect((i.criteria?.query ?? '').toLowerCase()).toContain('database migration');
  });

  it('plain name searches stay filename searches (not content_search)', () => {
    const i = parseIntent('Find the AWS report.', ctx());
    expect(i.kind).toBe('search');
    expect(i.kind).not.toBe('content_search');
  });
});
