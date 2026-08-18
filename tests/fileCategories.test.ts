import { describe, it, expect } from 'vitest';
import {
  FILE_CATEGORIES,
  categoryByKey,
  primaryExtension,
  categoryForWord,
  categoryForExtension
} from '../src/shared/fileCategories';

describe('file categories — centralized natural-language mapping', () => {
  it('defines the spec categories', () => {
    const keys = FILE_CATEGORIES.map((c) => c.key);
    for (const k of ['video', 'image', 'audio', 'document', 'spreadsheet', 'presentation', 'archive', 'application', 'code']) {
      expect(keys, `missing category ${k}`).toContain(k);
    }
  });

  it('primary extension is the first listed extension', () => {
    expect(primaryExtension(categoryByKey('video')!)).toBe('mp4');
    expect(primaryExtension(categoryByKey('spreadsheet')!)).toBe('xlsx');
    expect(primaryExtension(categoryByKey('archive')!)).toBe('zip');
    expect(primaryExtension(categoryByKey('application')!)).toBe('exe');
  });

  it('matches category words, labels and aliases case-insensitively', () => {
    expect(categoryForWord('video')?.key).toBe('video');
    expect(categoryForWord('videos')?.key).toBe('video');
    expect(categoryForWord('Video')?.key).toBe('video');
    expect(categoryForWord('excel')?.key).toBe('spreadsheet');
    expect(categoryForWord('spreadsheets')?.key).toBe('spreadsheet');
    expect(categoryForWord('installers')?.key).toBe('application');
    expect(categoryForWord('photos')?.key).toBe('image');
    expect(categoryForWord('music')?.key).toBe('audio');
  });

  it('returns null for unknown words', () => {
    expect(categoryForWord('banana')).toBeNull();
    expect(categoryForWord('')).toBeNull();
  });

  it('maps an extension to its category', () => {
    expect(categoryForExtension('mp4')?.key).toBe('video');
    expect(categoryForExtension('.pdf')?.key).toBe('document');
    expect(categoryForExtension('exe')?.key).toBe('application');
    expect(categoryForExtension('nope')).toBeNull();
  });
});
