import { describe, it, expect } from 'vitest';
import {
  computeCpuPercent,
  detectNetworkState,
  formatGigabytes,
  formatThroughput
} from '../src/shared/systemMetrics';

describe('computeCpuPercent — delta CPU utilization', () => {
  it('computes 25% when a quarter of the delta is busy', () => {
    const prev = { idle: 100, total: 200 };
    const next = { idle: 175, total: 300 }; // idle +75, total +100 → busy 25
    expect(computeCpuPercent(prev, next)).toBe(25);
  });

  it('computes 0% when nothing is busy', () => {
    const prev = { idle: 100, total: 200 };
    const next = { idle: 200, total: 300 };
    expect(computeCpuPercent(prev, next)).toBe(0);
  });

  it('returns null for the first sample (no delta)', () => {
    expect(computeCpuPercent({ idle: 100, total: 200 }, { idle: 100, total: 200 })).toBeNull();
  });

  it('returns null on impossible deltas instead of fabricating a number', () => {
    expect(computeCpuPercent({ idle: 100, total: 200 }, { idle: 50, total: 210 })).toBeNull();
    expect(computeCpuPercent({ idle: 100, total: 200 }, { idle: 200, total: 210 })).toBeNull();
  });

  it('clamps to 0-100', () => {
    expect(computeCpuPercent({ idle: 100, total: 200 }, { idle: 101, total: 300 })).toBeLessThanOrEqual(100);
  });
});

describe('formatThroughput — real network throughput display', () => {
  it('formats bytes per second', () => {
    expect(formatThroughput(512)).toBe('512 B/s');
  });

  it('formats KB/s and MB/s', () => {
    expect(formatThroughput(2 * 1024)).toBe('2.0 KB/s');
    expect(formatThroughput(12.4 * 1024 * 1024)).toBe('12.4 MB/s');
  });

  it('formats GB/s', () => {
    expect(formatThroughput(1.5 * 1024 * 1024 * 1024)).toBe('1.5 GB/s');
  });

  it('returns an em dash for invalid input instead of a fake number', () => {
    expect(formatThroughput(-5)).toBe('—');
    expect(formatThroughput(Number.NaN)).toBe('—');
  });
});

describe('formatGigabytes', () => {
  it('formats bytes as one-decimal GB', () => {
    expect(formatGigabytes(16 * 1024 ** 3)).toBe('16.0');
    expect(formatGigabytes(6.7 * 1024 ** 3)).toBe('6.7');
  });

  it('returns 0 for negative / non-finite input', () => {
    expect(formatGigabytes(-1)).toBe('0');
    expect(formatGigabytes(Number.NaN)).toBe('0');
  });
});

describe('detectNetworkState', () => {
  it('reports online when a non-internal IPv4 interface exists', () => {
    const net = {
      lo: [{ internal: true, family: 'IPv4' }],
      'Wi-Fi': [{ internal: false, family: 'IPv4' }]
    };
    expect(detectNetworkState(net)).toBe('online');
  });

  it('reports online for numeric IPv4 family too', () => {
    const net = { eth0: [{ internal: false, family: 4 }] };
    expect(detectNetworkState(net)).toBe('online');
  });

  it('reports offline when only loopback / internal interfaces exist', () => {
    const net = { lo: [{ internal: true, family: 'IPv4' }] };
    expect(detectNetworkState(net)).toBe('offline');
  });

  it('reports offline when there are no interfaces at all', () => {
    expect(detectNetworkState({})).toBe('offline');
    expect(detectNetworkState({ eth0: undefined })).toBe('offline');
  });

  it('ignores IPv6-only adapters unless they are the active interface', () => {
    const net = { 'v6-only': [{ internal: false, family: 'IPv6' }] };
    expect(detectNetworkState(net)).toBe('offline');
  });
});
