import type { FileEntry } from '../../../shared/types';

// ---------------------------------------------------------------------------
// Icon system: lightweight inline SVGs (stroke-based, currentColor). FileIcon
// maps a FileEntry to a type-appropriate icon + semantic tint. No emoji.
// ---------------------------------------------------------------------------

const S = 16;

interface IconProps {
  size?: number;
  className?: string;
  title?: string;
}

function Icon({
  size = S,
  className,
  title,
  children
}: IconProps & { children: React.ReactNode }): React.JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden={title ? undefined : true}
      role={title ? 'img' : undefined}
    >
      {title ? <title>{title}</title> : null}
      {children}
    </svg>
  );
}

export function FolderIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    </Icon>
  );
}

export function DriveIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <rect x="3" y="6" width="18" height="12" rx="2.5" />
      <path d="M3 12h18" />
      <circle cx="17.5" cy="15" r="1" fill="currentColor" stroke="none" />
    </Icon>
  );
}

export function OneDriveIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <path d="M3.5 12.5a3.5 3.5 0 0 1 3.4-4.5 5 5 0 0 1 9.4-1 4.6 4.6 0 0 1 4.2 5.5 4.6 4.6 0 0 1-4.6 3.5H7.5A4 4 0 0 1 3.5 12.5z" />
      <path d="M9 14.5l3-3 3 3M12 11.5V18" />
    </Icon>
  );
}

export function FileGenericIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M14 3v4h4" />
    </Icon>
  );
}

export function FileTextIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M14 3v4h4" />
      <path d="M9 13h6M9 17h6" />
    </Icon>
  );
}

export function FileImageIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M14 3v4h4" />
      <circle cx="10" cy="13" r="1.5" />
      <path d="M9 18l3-3 2.5 2.5M16 18l-2-2" />
    </Icon>
  );
}

export function FileVideoIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M14 3v4h4" />
      <path d="M10 12.5l4 2.5-4 2.5z" fill="currentColor" stroke="none" />
    </Icon>
  );
}

export function FileAudioIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M14 3v4h4" />
      <path d="M11 16v-4l3-1v4" />
      <circle cx="9.5" cy="16" r="1.5" />
      <circle cx="12.5" cy="15" r="1.5" />
    </Icon>
  );
}

export function FileCodeIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M14 3v4h4" />
      <path d="M9.5 13l-2 2 2 2M14.5 13l2 2-2 2" />
    </Icon>
  );
}

export function FileArchiveIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M14 3v4h4" />
      <path d="M10 12h4M10 15h4M9 10h6" />
    </Icon>
  );
}

export function FilePdfIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M14 3v4h4" />
      <path d="M9 16v-4M9 16h1.6a1.2 1.2 0 0 0 0-2.4H9M14 12v4M14 12h1.2a1.2 1.2 0 0 1 0 2.4H14" />
    </Icon>
  );
}

export function FileDocIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M14 3v4h4" />
      <rect x="9" y="12" width="6" height="5" rx="1" />
    </Icon>
  );
}

export function SearchIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M20 20l-4-4" />
    </Icon>
  );
}

export function AgentIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <path d="M12 3l1.8 4.6L18 9l-4.2 1.4L12 15l-1.8-4.6L6 9l4.2-1.4z" />
      <path d="M18.5 14.5l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9z" />
    </Icon>
  );
}

export function VisionIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
      <circle cx="12" cy="12" r="3" />
    </Icon>
  );
}

export function HomeIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <path d="M4 11l8-7 8 7" />
      <path d="M6 9.5V20h12V9.5" />
    </Icon>
  );
}

export function CpuIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <rect x="6" y="6" width="12" height="12" rx="2" />
      <rect x="9.5" y="9.5" width="5" height="5" />
      <path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3" />
    </Icon>
  );
}

export function MemoryIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <rect x="3" y="7" width="18" height="10" rx="2" />
      <path d="M7 7v10M11 7v10M15 7v10M19 7v10" />
    </Icon>
  );
}

export function NetworkIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <circle cx="12" cy="12" r="2" />
      <path d="M7.5 7.5a7 7 0 0 0 0 9M16.5 7.5a7 7 0 0 1 0 9M4.5 4.5a11 11 0 0 0 0 15M19.5 4.5a11 11 0 0 1 0 15" />
    </Icon>
  );
}

export function BackIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <path d="M15 5l-7 7 7 7" />
    </Icon>
  );
}

export function ForwardIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <path d="M9 5l7 7-7 7" />
    </Icon>
  );
}

export function UpIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <path d="M5 15l7-7 7 7" />
    </Icon>
  );
}

export function RefreshIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <path d="M20 12a8 8 0 1 1-2.5-5.8" />
      <path d="M20 3v4h-4" />
    </Icon>
  );
}

export function GridIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="1.5" />
    </Icon>
  );
}

export function ListIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <path d="M4 6h16M4 12h16M4 18h16" />
      <path d="M8 6v0M8 12v0M8 18v0" strokeWidth="2.4" />
    </Icon>
  );
}

export function SortIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <path d="M8 5v14M8 5l-3 3M8 5l3 3M16 19V5M16 19l-3-3M16 19l3-3" />
    </Icon>
  );
}

export function FilterIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <path d="M4 5h16l-6 7v6l-4 2v-8z" />
    </Icon>
  );
}

export function StarIcon({ filled, ...p }: IconProps & { filled?: boolean }): React.JSX.Element {
  return (
    <Icon {...p}>
      <path
        d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 17l-5.2 2.6 1-5.8-4.3-4.1 5.9-.9z"
        fill={filled ? 'currentColor' : 'none'}
      />
    </Icon>
  );
}

export function TrashIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <path d="M4 7h16M9 7V5h6v2M6.5 7l1 13h9l1-13M10 11v6M14 11v6" />
    </Icon>
  );
}

export function PlusIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <path d="M12 5v14M5 12h14" />
    </Icon>
  );
}

export function CopyIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <rect x="8" y="8" width="11" height="11" rx="2" />
      <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
    </Icon>
  );
}

export function CloseIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <path d="M6 6l12 12M18 6L6 18" />
    </Icon>
  );
}

export function SettingsIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <circle cx="12" cy="12" r="3" />
      <path d="M19 12a7 7 0 0 0-.2-1.6l2-1.5-2-3.4-2.3 1a7 7 0 0 0-2.7-1.6L13.5 2h-3l-.3 2.9a7 7 0 0 0-2.7 1.6l-2.3-1-2 3.4 2 1.5A7 7 0 0 0 5 12c0 .6.1 1.1.2 1.6l-2 1.5 2 3.4 2.3-1a7 7 0 0 0 2.7 1.6l.3 2.9h3l.3-2.9a7 7 0 0 0 2.7-1.6l2.3 1 2-3.4-2-1.5c.1-.5.2-1 .2-1.6z" />
    </Icon>
  );
}

export function AnalyticsIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <path d="M4 20V4M4 20h16" />
      <path d="M8 16v-4M12 16V8M16 16v-6" />
    </Icon>
  );
}

export function CleanupIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <path d="M4 12a8 8 0 1 1 2.3 5.7" />
      <path d="M4 20v-4h4" />
    </Icon>
  );
}

export function RecentIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7v5l3.5 2" />
    </Icon>
  );
}

export function AutomationIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <path d="M13 3L4 14h6l-1 7 9-11h-6z" />
    </Icon>
  );
}

export function ChevronDownIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <path d="M6 9l6 6 6-6" />
    </Icon>
  );
}

export function AlertIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <path d="M12 4L2.5 20h19z" />
      <path d="M12 10v4M12 17v0.01" />
    </Icon>
  );
}

export function CheckIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <path d="M5 13l4 4L19 7" />
    </Icon>
  );
}

export function CommandIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <path d="M9 6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3z" />
    </Icon>
  );
}

export function VaultIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <rect x="4" y="10" width="16" height="10" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v2.5" />
    </Icon>
  );
}

export function LockIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3M12 14.5v2" />
    </Icon>
  );
}

export function UnlockIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 7.5-2.6M12 14.5v2" />
    </Icon>
  );
}

export function CutIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <circle cx="6" cy="6" r="2.5" />
      <circle cx="6" cy="18" r="2.5" />
      <path d="M8.1 7.5L20 19M8.1 16.5L20 5M12.5 12l-2.2-1.7" />
    </Icon>
  );
}

export function PasteIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <rect x="5" y="5" width="14" height="16" rx="2" />
      <path d="M9 5V4a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v1M9 12h6M9 16h6" />
    </Icon>
  );
}

export function GpuIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <rect x="5" y="5" width="14" height="11" rx="2" />
      <path d="M9 16v3M15 16v3M5 9H2M22 9h-3M5 13H2M22 13h-3" />
      <circle cx="12" cy="10.5" r="2" />
    </Icon>
  );
}

export function SparkIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" />
      <path d="M18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z" />
    </Icon>
  );
}

export function PinIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <path d="M9 4h6l-1 5 3 3v2H12v5l-1 1-1-1v-5H6v-2l3-3z" />
    </Icon>
  );
}

export function ExpandIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3" />
    </Icon>
  );
}

export function MoreIcon(p: IconProps): React.JSX.Element {
  return (
    <Icon {...p}>
      <circle cx="5" cy="12" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="19" cy="12" r="1.3" fill="currentColor" stroke="none" />
    </Icon>
  );
}

// ---------------------------------------------------------------------------
// FileIcon: extension-aware icon for file entries.
// ---------------------------------------------------------------------------

const EXT_ICON: Record<string, (p: IconProps) => React.JSX.Element> = {
  // text / docs
  txt: FileTextIcon, md: FileTextIcon, markdown: FileTextIcon, log: FileTextIcon, csv: FileTextIcon, tsv: FileTextIcon, json: FileTextIcon, xml: FileTextIcon, yml: FileTextIcon, yaml: FileTextIcon, ini: FileTextIcon, cfg: FileTextIcon, toml: FileTextIcon, env: FileTextIcon, sql: FileTextIcon,
  doc: FileDocIcon, docx: FileDocIcon, rtf: FileDocIcon, odt: FileDocIcon,
  pdf: FilePdfIcon,
  // images
  png: FileImageIcon, jpg: FileImageIcon, jpeg: FileImageIcon, gif: FileImageIcon, bmp: FileImageIcon, webp: FileImageIcon, svg: FileImageIcon, tiff: FileImageIcon, ico: FileImageIcon,
  // video
  mp4: FileVideoIcon, mkv: FileVideoIcon, avi: FileVideoIcon, mov: FileVideoIcon, wmv: FileVideoIcon, webm: FileVideoIcon, m4v: FileVideoIcon, mpg: FileVideoIcon, mpeg: FileVideoIcon,
  // audio
  mp3: FileAudioIcon, wav: FileAudioIcon, flac: FileAudioIcon, aac: FileAudioIcon, ogg: FileAudioIcon, m4a: FileAudioIcon, wma: FileAudioIcon, opus: FileAudioIcon,
  // code
  ts: FileCodeIcon, tsx: FileCodeIcon, js: FileCodeIcon, jsx: FileCodeIcon, mjs: FileCodeIcon, cjs: FileCodeIcon, py: FileCodeIcon, java: FileCodeIcon, c: FileCodeIcon, h: FileCodeIcon, cpp: FileCodeIcon, hpp: FileCodeIcon, cs: FileCodeIcon, go: FileCodeIcon, rs: FileCodeIcon, rb: FileCodeIcon, php: FileCodeIcon, html: FileCodeIcon, htm: FileCodeIcon, css: FileCodeIcon, scss: FileCodeIcon, sh: FileCodeIcon, bat: FileCodeIcon, ps1: FileCodeIcon,
  // archives
  zip: FileArchiveIcon, rar: FileArchiveIcon, '7z': FileArchiveIcon, tar: FileArchiveIcon, gz: FileArchiveIcon, bz2: FileArchiveIcon, xz: FileArchiveIcon, iso: FileArchiveIcon,
  // executables / others
  exe: FileGenericIcon, dll: FileGenericIcon, msi: FileGenericIcon, apk: FileGenericIcon, deb: FileGenericIcon, app: FileGenericIcon
};

export function extOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

/** Icon component for a file-system entry (kind + extension aware). */
export function FileEntryIcon({ entry, size = 20, className }: { entry: Pick<FileEntry, 'kind' | 'name'>; size?: number; className?: string }): React.JSX.Element {
  if (entry.kind === 'directory') {
    return <FolderIcon size={size} className={className} />;
  }
  const IconComp = EXT_ICON[extOf(entry.name)] ?? FileGenericIcon;
  return <IconComp size={size} className={className} />;
}
