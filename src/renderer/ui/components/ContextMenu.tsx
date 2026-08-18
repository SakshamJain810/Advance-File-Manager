import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ContextMenuItem, ContextMenuItemId } from '../../services/contextMenuService';
import { computeContextMenuPosition } from '../contextMenuPosition';

const EDGE_GAP = 6;

export interface ContextMenuProps {
  /** Pointer clientX where the menu was requested. */
  x: number;
  /** Pointer clientY where the menu was requested. */
  y: number;
  items: ContextMenuItem[];
  onAction(id: ContextMenuItemId): void;
  onClose(): void;
}

/**
 * Shared context-menu surface used by the Explorer and the Agent Results
 * workspace (and any future surfaces that build ContextMenuItem[]).
 *
 * Behavior guaranteed here (once, not per-view):
 * - Stays inside the viewport: flips above the pointer when there is not
 *   enough room below, clamps to the window edges, and caps its height so a
 *   long menu scrolls internally instead of overflowing the window.
 * - Wheel/trackpad only scrolls the menu while the pointer is over it
 *   (native overflow scrolling + `overscroll-behavior: contain`, so the
 *   Explorer page never scrolls instead of / along with the menu).
 * - Keyboard: ArrowUp/Down cycle enabled items, Home/End jump to first/last,
 *   Enter/Space activates the focused item, Escape dismisses.
 * - Clicking outside the menu or blurring the window dismisses it.
 * - Clicking an item executes exactly once; clicking a disabled item does
 *   nothing.
 */
export function ContextMenu({ x, y, items, onAction, onClose }: ContextMenuProps): React.JSX.Element {
  const menuRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<(HTMLDivElement | null)[]>([]);
  const [pos, setPos] = useState<{ left: number; top: number; maxHeight: number } | null>(null);
  const [visible, setVisible] = useState(false);

  // Measure the (hidden) menu once, then place it inside the viewport. Runs
  // before paint, so the menu never flashes at 0,0 or outside the window.
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setPos(
      computeContextMenuPosition({
        x,
        y,
        menuWidth: rect.width,
        menuHeight: rect.height,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        gap: EDGE_GAP
      })
    );
    setVisible(true);
  }, [x, y]);

  // Dismiss on outside click / window blur (one place, works for every view).
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('.context-menu')) onClose();
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('blur', onClose);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose]);

  // Focus the first enabled item once the menu is placed.
  useEffect(() => {
    if (!visible) return;
    const first = itemRefs.current.findIndex((el, i) => el !== null && items[i]?.enabled);
    itemRefs.current[first]?.focus();
  }, [visible, items]);

  const focusItem = useCallback((index: number) => {
    itemRefs.current[index]?.focus();
  }, []);

  const moveFocus = useCallback(
    (dir: 1 | -1) => {
      const els = itemRefs.current;
      const enabled = items.map((it, i) => it.enabled && els[i] !== null);
      const current = document.activeElement;
      let idx = els.findIndex((el, i) => el === current && enabled[i]);
      if (idx === -1) idx = dir === 1 ? -1 : items.length;
      // Wrap around like native menus; only enabled items receive focus.
      for (let step = 0; step < items.length; step += 1) {
        idx = (idx + dir + items.length) % items.length;
        if (enabled[idx]) {
          focusItem(idx);
          return;
        }
      }
    },
    [items, focusItem]
  );

  const jump = useCallback(
    (target: 'first' | 'last') => {
      const els = itemRefs.current;
      const enabled = items.map((it, i) => it.enabled && els[i] !== null);
      if (target === 'first') {
        const i = enabled.findIndex(Boolean);
        if (i >= 0) focusItem(i);
      } else {
        for (let i = items.length - 1; i >= 0; i -= 1) {
          if (enabled[i]) {
            focusItem(i);
            return;
          }
        }
      }
    },
    [items, focusItem]
  );

  const onKeyDown = (e: React.KeyboardEvent) => {
    switch (e.key) {
      case 'Escape':
        e.preventDefault();
        onClose();
        break;
      case 'ArrowDown':
        e.preventDefault();
        moveFocus(1);
        break;
      case 'ArrowUp':
        e.preventDefault();
        moveFocus(-1);
        break;
      case 'Home':
        e.preventDefault();
        jump('first');
        break;
      case 'End':
        e.preventDefault();
        jump('last');
        break;
      case 'Enter':
      case ' ':
        e.preventDefault();
        {
          const active = document.activeElement;
          const i = itemRefs.current.findIndex((el) => el === active);
          if (i >= 0 && items[i]?.enabled) onAction(items[i].id);
        }
        break;
      default:
        break;
    }
  };

  return (
    <div
      ref={menuRef}
      role="menu"
      className="context-menu"
      style={{
        left: pos?.left ?? 0,
        top: pos?.top ?? 0,
        maxHeight: pos?.maxHeight,
        visibility: visible ? 'visible' : 'hidden'
      }}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => e.preventDefault()}
    >
      {items.map((item, i) => (
        <div key={item.id}>
          {item.separatorBefore && <div className="context-menu-separator" />}
          <div
            ref={(el) => {
              itemRefs.current[i] = el;
            }}
            role="menuitem"
            tabIndex={-1}
            aria-disabled={!item.enabled}
            className={`context-menu-item${item.enabled ? '' : ' disabled'}${item.danger ? ' danger' : ''}`}
            onClick={(e) => {
              e.stopPropagation();
              if (item.enabled) onAction(item.id);
            }}
          >
            <span>{item.label}</span>
            {item.shortcut && <span className="context-menu-shortcut">{item.shortcut}</span>}
          </div>
        </div>
      ))}
    </div>
  );
}
