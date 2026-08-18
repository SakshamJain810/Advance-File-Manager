// ---------------------------------------------------------------------------
// Context-menu viewport placement (pure, unit-testable).
//
// The menu is `position: fixed` and positioned at the pointer. When it would
// overflow the viewport it is flipped above the pointer (or clamped) so the
// whole menu stays visible; a very tall menu is height-capped and scrolls
// internally instead of extending past the window edge.
// ---------------------------------------------------------------------------

export interface ContextMenuPositionInput {
  /** Pointer clientX. */
  x: number;
  /** Pointer clientY. */
  y: number;
  /** Measured menu width (px). */
  menuWidth: number;
  /** Measured menu height (px). */
  menuHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  /** Padding from the viewport edges. */
  gap?: number;
}

export interface ContextMenuPosition {
  left: number;
  top: number;
  /** Max height the menu may occupy so it always fits the viewport. */
  maxHeight: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(Math.max(v, lo), hi);
}

export function computeContextMenuPosition(input: ContextMenuPositionInput): ContextMenuPosition {
  const gap = input.gap ?? 6;
  const vw = Math.max(0, input.viewportWidth);
  const vh = Math.max(0, input.viewportHeight);

  // Never allow the menu to be larger than the viewport minus the edge gaps.
  const menuWidth = Math.min(input.menuWidth, Math.max(0, vw - 2 * gap));
  const menuHeight = Math.min(input.menuHeight, Math.max(0, vh - 2 * gap));
  const maxHeight = Math.max(0, vh - 2 * gap);

  // Horizontal: keep the whole menu inside the window.
  const left = clamp(input.x, gap, Math.max(gap, vw - menuWidth - gap));

  // Vertical: prefer opening below the pointer; flip above when there is not
  // enough room below, then clamp into the viewport.
  let top: number;
  if (input.y + menuHeight + gap <= vh) {
    top = input.y;
  } else {
    top = input.y - menuHeight - gap;
  }
  top = clamp(top, gap, Math.max(gap, vh - menuHeight - gap));

  return { left, top, maxHeight };
}
