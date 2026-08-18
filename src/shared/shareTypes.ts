// ---------------------------------------------------------------------------
// Unified Share / Send To destination model.
//
// One normalized model for EVERY destination the feature can reach: real
// Windows SendTo shortcuts, real user shell folders, real drives, real
// registered Windows share targets (UWP share contracts) and the native
// Windows Share Sheet. The UI and the agent never care HOW a destination
// works — the main-process service decides the correct native operation.
//
// Every value is real OS data discovered at runtime. Nothing is hardcoded.
// ---------------------------------------------------------------------------

export type ShareDestinationCategory =
  | 'windows'
  | 'application'
  | 'cloud'
  | 'device'
  | 'network'
  | 'share_sheet'
  | 'system';

export type ShareDestinationType =
  | 'send_to'
  | 'share_target'
  | 'native_share_sheet'
  | 'folder_destination'
  | 'application_destination'
  | 'device_destination';

export type ShareDestinationSource =
  | 'sendto_folder'
  | 'user_shell_folder'
  | 'drive'
  | 'share_contract'
  | 'share_sheet';

export interface ShareDestination {
  /** Stable id derived from the real source (never user text). */
  id: string;
  /** Real display name from Windows (shortcut name / app display name). */
  displayName: string;
  category: ShareDestinationCategory;
  type: ShareDestinationType;
  source: ShareDestinationSource;
  /** Absolute path of the real .lnk inside the user's SendTo folder (send_to). */
  lnkPath?: string;
  /** Resolved shortcut target path (real, from the .lnk itself). */
  targetPath?: string;
  /** Package family name of a real registered share target. */
  packageFamily?: string;
  /** Real folder path for folder destinations (shell folder / drive root). */
  folderPath?: string;
  availability: 'available' | 'unavailable';
  unavailableReason?: string;
  /** True when the destination can receive files. */
  supportsFiles: boolean;
  /** True when the destination can receive folders. */
  supportsFolders: boolean;
  /** True when multiple selected items can be sent at once. */
  supportsMultiple: boolean;
  /** Short honest sublabel (eg "via Windows Share Sheet"). */
  hint?: string;
  /** Internal deterministic ordering key (never user-visible). */
  index?: number;
}

/** UI group headers — order is the deterministic display order. */
export const SHARE_GROUP_ORDER = ['recent', 'windows', 'applications', 'share_sheet'] as const;
export type ShareGroupKey = (typeof SHARE_GROUP_ORDER)[number];

export interface ShareExecutionResult {
  ok: boolean;
  /** Real, actionable error when ok is false. */
  error?: string;
  /** Human summary of what really happened (eg "Sent 2 item(s)"). */
  executed?: string;
}

export interface ShareDiscoverResponse {
  destinations: ShareDestination[];
  /** True when discovery is real and current (fresh or short-cached). */
  fresh: boolean;
  /** Real Windows errors during discovery (never fabricated). */
  warnings: string[];
  timestamp: number;
}
