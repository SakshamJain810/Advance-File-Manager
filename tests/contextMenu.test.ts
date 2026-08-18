import { describe, it, expect } from 'vitest';
import { buildContextMenu, type ContextMenuItem } from '../src/renderer/services/contextMenuService';

function byId(items: ContextMenuItem[], id: string): ContextMenuItem | undefined {
  return items.find((i) => i.id === id);
}

describe('buildContextMenu — Explorer parity states', () => {
  it('FILE selection: Open is enabled and opens with the OS', () => {
    const items = buildContextMenu({
      hasSelection: true,
      hasClipboard: false,
      targetIsDirectory: false,
      singleTarget: true,
      targetIsZip: false
    });
    expect(byId(items, 'open')?.enabled).toBe(true);
    expect(byId(items, 'openWith')?.enabled).toBe(true);
    expect(byId(items, 'openInNewTab')?.enabled).toBe(false); // never pretend a file is a folder
    // ONE unified Share / Send To action for files AND folders.
    expect(byId(items, 'shareSendTo')?.enabled).toBe(true);
    expect(byId(items, 'sendTo')).toBeUndefined();
    expect(byId(items, 'share')).toBeUndefined();
    expect(byId(items, 'properties')?.enabled).toBe(true);
  });

  it('FOLDER selection: Open/Open in New Tab enabled, file-only actions disabled', () => {
    const items = buildContextMenu({
      hasSelection: true,
      hasClipboard: false,
      targetIsDirectory: true,
      singleTarget: true,
      targetIsZip: false
    });
    expect(byId(items, 'open')?.enabled).toBe(true);
    expect(byId(items, 'openInNewTab')?.enabled).toBe(true);
    expect(byId(items, 'openWith')?.enabled).toBe(false);
    // The unified action works on folders (and multi-selection).
    expect(byId(items, 'shareSendTo')?.enabled).toBe(true);
  });

  it('ZIP file: extract actions appear; ordinary file does not get them', () => {
    const zipItems = buildContextMenu({
      hasSelection: true,
      hasClipboard: false,
      targetIsDirectory: false,
      singleTarget: true,
      targetIsZip: true
    });
    expect(byId(zipItems, 'extractHere')?.enabled).toBe(true);
    expect(byId(zipItems, 'extractToFolder')?.enabled).toBe(true);

    const txtItems = buildContextMenu({
      hasSelection: true,
      hasClipboard: false,
      targetIsDirectory: false,
      singleTarget: true,
      targetIsZip: false
    });
    expect(byId(txtItems, 'extractHere')?.enabled).toBe(false);
    expect(byId(txtItems, 'extractToFolder')?.enabled).toBe(false);
  });

  it('MULTI-SELECTION: destructive/compress/copy available, single-only actions disabled', () => {
    const items = buildContextMenu({
      hasSelection: true,
      hasClipboard: false,
      targetIsDirectory: false,
      singleTarget: false,
      targetIsZip: false
    });
    expect(byId(items, 'copy')?.enabled).toBe(true);
    expect(byId(items, 'cut')?.enabled).toBe(true);
    expect(byId(items, 'compress')?.enabled).toBe(true);
    expect(byId(items, 'delete')?.enabled).toBe(true);
    expect(byId(items, 'rename')?.enabled).toBe(true);
    expect(byId(items, 'openWith')?.enabled).toBe(false);
    expect(byId(items, 'properties')?.enabled).toBe(false);
    expect(byId(items, 'shareSendTo')?.enabled).toBe(true);
  });

  it('BACKGROUND (no selection): New Folder, Paste and Refresh appear', () => {
    const items = buildContextMenu({
      hasSelection: false,
      hasClipboard: true,
      targetIsDirectory: false,
      singleTarget: false,
      targetIsZip: false
    });
    expect(byId(items, 'newFolder')?.enabled).toBe(true);
    expect(byId(items, 'refresh')?.enabled).toBe(true);
    expect(byId(items, 'paste')?.enabled).toBe(true);
    expect(byId(items, 'open')?.enabled).toBe(false);
    expect(byId(items, 'delete')?.enabled).toBe(false);
  });
});
