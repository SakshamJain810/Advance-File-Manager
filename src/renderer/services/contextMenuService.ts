export type ContextMenuItemId =
  | 'open'
  | 'openInNewTab'
  | 'openWith'
  | 'openLocation'
  | 'rename'
  | 'copy'
  | 'cut'
  | 'paste'
  | 'duplicate'
  | 'copyPath'
  | 'compress'
  | 'extractHere'
  | 'extractToFolder'
  | 'properties'
  | 'createShortcut'
  | 'shareSendTo'
  | 'delete'
  | 'deletePermanently'
  | 'newFolder'
  | 'newFile'
  | 'copyRelativePath'
  | 'hash'
  | 'lock'
  | 'unlock'
  | 'refresh';

export interface ContextMenuItem {
  id: ContextMenuItemId;
  label: string;
  shortcut?: string;
  enabled: boolean;
  danger?: boolean;
  separatorBefore?: boolean;
}

export interface ContextMenuRequest {
  hasSelection: boolean;
  hasClipboard: boolean;
  targetIsDirectory: boolean;
  /** True when exactly one item is targeted. */
  singleTarget: boolean;
  /** True when the targeted file is a .zip archive. */
  targetIsZip: boolean;
  /** True when the selection contains at least one locked item (vault). */
  hasLocked: boolean;
  /** True when the selection contains at least one unlocked item. */
  hasUnlocked: boolean;
}

export function buildContextMenu(req: ContextMenuRequest): ContextMenuItem[] {
  const items: ContextMenuItem[] = [
    {
      id: 'open',
      label: 'Open',
      // Folders navigate inside AFM-X; files open with the OS default application.
      enabled: req.hasSelection
    },
    {
      id: 'openInNewTab',
      label: 'Open in New Tab',
      enabled: req.hasSelection && req.targetIsDirectory
    },
    {
      id: 'openWith',
      label: 'Open With…',
      enabled: req.hasSelection && !req.targetIsDirectory && req.singleTarget
    },
    {
      id: 'openLocation',
      label: 'Open Location',
      enabled: req.hasSelection && req.singleTarget
    },
    {
      id: 'rename',
      label: 'Rename',
      shortcut: 'F2',
      enabled: req.hasSelection,
      separatorBefore: true
    },
    {
      id: 'copy',
      label: 'Copy',
      shortcut: 'Ctrl+C',
      enabled: req.hasSelection
    },
    {
      id: 'cut',
      label: 'Cut',
      shortcut: 'Ctrl+X',
      enabled: req.hasSelection
    },
    {
      id: 'paste',
      label: 'Paste',
      shortcut: 'Ctrl+V',
      enabled: req.hasClipboard
    },
    {
      id: 'duplicate',
      label: 'Duplicate',
      enabled: req.hasSelection
    },
    {
      id: 'copyPath',
      label: 'Copy Path',
      enabled: req.hasSelection && req.singleTarget,
      separatorBefore: true
    },
    {
      id: 'copyRelativePath',
      label: 'Copy Relative Path',
      // One relative path per selected item; multi-selection supported.
      enabled: req.hasSelection
    },
    {
      id: 'hash',
      label: 'Hash (SHA-256)',
      // Real streamed hash — files only, single selection.
      enabled: req.hasSelection && req.singleTarget && !req.targetIsDirectory
    },
    {
      id: 'compress',
      label: 'Compress to ZIP',
      enabled: req.hasSelection
    },
    {
      id: 'extractHere',
      label: 'Extract Here',
      enabled: req.hasSelection && req.singleTarget && req.targetIsZip
    },
    {
      id: 'extractToFolder',
      label: 'Extract to Folder…',
      enabled: req.hasSelection && req.singleTarget && req.targetIsZip
    },
    {
      id: 'createShortcut',
      label: 'Create Shortcut',
      enabled: req.hasSelection && req.singleTarget
    },
    {
      id: 'shareSendTo',
      label: 'Share / Send To…',
      // ONE unified feature: real Windows destinations, share targets and the
      // native share sheet. Files AND folders, single AND multi selection.
      enabled: req.hasSelection
    },
    {
      // Secure Vault: lock never applies to already-locked items; unlock never
      // applies to unlocked items. A mixed selection shows both actions.
      id: 'lock',
      label: 'Lock',
      enabled: req.hasSelection && req.hasUnlocked,
      separatorBefore: true
    },
    {
      id: 'unlock',
      label: 'Unlock',
      enabled: req.hasSelection && req.hasLocked
    },
    {
      id: 'properties',
      label: 'Properties',
      enabled: req.hasSelection && req.singleTarget,
      separatorBefore: true
    },
    {
      id: 'delete',
      label: 'Delete',
      shortcut: 'Del',
      enabled: req.hasSelection,
      danger: true
    },
    {
      id: 'deletePermanently',
      label: 'Delete Permanently',
      enabled: req.hasSelection,
      danger: true
    }
  ];

  if (!req.hasSelection) {
    items.push({ id: 'newFolder', label: 'New Folder', shortcut: 'Ctrl+Shift+N', enabled: true, separatorBefore: true });
    items.push({ id: 'newFile', label: 'New File', enabled: true });
    items.push({ id: 'refresh', label: 'Refresh', shortcut: 'F5', enabled: true });
  }

  return items;
}
