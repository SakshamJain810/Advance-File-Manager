import { describe, it, expect } from 'vitest';
import { computeContextMenuPosition } from '../src/renderer/ui/contextMenuPosition';

const VP = { viewportWidth: 1280, viewportHeight: 800 };

describe('computeContextMenuPosition — viewport-safe context menu placement', () => {
  it('opens below the pointer when there is room', () => {
    const p = computeContextMenuPosition({ x: 300, y: 200, menuWidth: 200, menuHeight: 320, ...VP });
    expect(p.left).toBe(300);
    expect(p.top).toBe(200);
  });

  it('flips above the pointer when there is not enough room below', () => {
    // Menu (320) + gap (6) would end at 706+6 > 800 if opened at y=700.
    const p = computeContextMenuPosition({ x: 300, y: 700, menuWidth: 200, menuHeight: 320, ...VP });
    expect(p.top).toBeLessThan(700); // opened above the pointer
    expect(p.top).toBeGreaterThanOrEqual(6);
    expect(p.top + 320).toBeLessThanOrEqual(800);
  });

  it('clamps horizontally inside the viewport', () => {
    const right = computeContextMenuPosition({ x: 1270, y: 100, menuWidth: 200, menuHeight: 200, ...VP });
    expect(right.left + 200).toBeLessThanOrEqual(1280);

    const left = computeContextMenuPosition({ x: 0, y: 100, menuWidth: 200, menuHeight: 200, ...VP });
    expect(left.left).toBeGreaterThanOrEqual(6);
  });

  it('caps the height for very long menus and stays inside the window', () => {
    // A menu taller than the viewport must be height-capped and scrollable,
    // and still positioned inside the window.
    const p = computeContextMenuPosition({ x: 100, y: 10, menuWidth: 220, menuHeight: 5000, ...VP });
    expect(p.maxHeight).toBe(800 - 12);
    expect(p.top).toBeGreaterThanOrEqual(6);
    expect(p.top + p.maxHeight).toBeLessThanOrEqual(800);
  });

  it('keeps a menu near the top edge inside the viewport', () => {
    const p = computeContextMenuPosition({ x: 100, y: 2, menuWidth: 200, menuHeight: 300, ...VP });
    expect(p.top).toBeGreaterThanOrEqual(6);
  });

  it('never returns NaN for degenerate viewports', () => {
    const p = computeContextMenuPosition({ x: 0, y: 0, menuWidth: 200, menuHeight: 300, viewportWidth: 0, viewportHeight: 0 });
    expect(p.left).toBe(6);
    expect(p.top).toBe(6);
    expect(Number.isFinite(p.maxHeight)).toBe(true);
  });
});
