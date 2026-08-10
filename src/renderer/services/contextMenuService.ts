export interface ContextMenuItem {
  id:
    | 'rename'
    | 'copy'
    | 'cut'
    | 'paste'
    | 'delete'
    | 'duplicate'
    | 'open'
    | 'openInNewTab'
    | 'openLocation';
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
}

export function buildContextMenu(req: ContextMenuRequest): ContextMenuItem[] {
  return [
    {
      id: 'open',
      label: 'Open',
      enabled: req.hasSelection && req.targetIsDirectory
    },
    {
      id: 'openInNewTab',
      label: 'Open in New Tab',
      enabled: req.hasSelection && req.targetIsDirectory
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
      enabled: req.hasSelection,
      separatorBefore: true
    },
    {
      id: 'delete',
      label: 'Delete',
      shortcut: 'Del',
      enabled: req.hasSelection,
      danger: true
    }
  ];
}
