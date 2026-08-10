import { describe, it, expect } from 'vitest';
import * as os from 'node:os';
import { getDrives, getDiskUsage } from '../src/main/drives';

describe('disk usage', () => {
  it('reports capacity, used, free and percentage for a real path', async () => {
    const usage = await getDiskUsage(os.homedir());
    expect(usage).not.toBeNull();
    expect(usage!.capacity).toBeGreaterThan(0);
    expect(usage!.free).toBeGreaterThanOrEqual(0);
    expect(usage!.used).toBeGreaterThanOrEqual(0);
    expect(usage!.percentUsed).toBeGreaterThanOrEqual(0);
    expect(usage!.percentUsed).toBeLessThanOrEqual(100);
  });

  it('returns null for a non-existent path', async () => {
    const usage = await getDiskUsage('Z:\\definitely-not-a-drive-xyz');
    expect(usage).toBeNull();
  });
});

describe('drive discovery', () => {
  it('returns typed DriveInfo entries', async () => {
    const drives = await getDrives();
    expect(Array.isArray(drives)).toBe(true);
    for (const d of drives) {
      expect(d.letter).toMatch(/^[A-Z]$/);
      expect(d.path).toMatch(/^[A-Z]:\\$/);
      expect(d.label).toBe(`${d.letter}:`);
    }
  });

  it('marks unavailable drives gracefully instead of throwing', async () => {
    const drives = await getDrives();
    const unavailable = drives.filter((d) => !d.available);
    // On a normal Windows box, some letters are always free; unavailable
    // entries must still carry a valid label.
    for (const d of unavailable) {
      expect(d.label).toBeTruthy();
      expect(d.capacity).toBeUndefined();
    }
  });

  it('finds the current OS drive as available', async () => {
    const drives = await getDrives();
    const root = process.env.SystemDrive ?? 'C:';
    const letter = root.replace(':', '');
    const match = drives.find((d) => d.letter === letter);
    expect(match).toBeDefined();
    expect(match!.available).toBe(true);
    expect(match!.capacity).toBeGreaterThan(0);
  });
});
