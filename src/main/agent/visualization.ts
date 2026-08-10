import type {
  DriveVisualization,
  FolderVisualization,
  StorageVisualization
} from '../../shared/agentTypes';
import * as drivesApi from '../drives';
import * as intelligenceApi from './intelligence';

// ---------------------------------------------------------------------------
// Filesystem visualization data model.
// Typed structures the future UI can render as storage bars, folder cards,
// usage graphs, file-type breakdowns and activity visualizations. No visual
// rendering happens here — only the data.
// ---------------------------------------------------------------------------

export async function buildStorageVisualization(): Promise<StorageVisualization> {
  const drives = await drivesApi.getDrives();
  const visuals: DriveVisualization[] = [];
  let totalCapacity = 0;
  let totalUsed = 0;
  let totalFree = 0;
  for (const drive of drives) {
    const usage = drive.available ? await drivesApi.getDiskUsage(drive.path) : null;
    if (usage) {
      totalCapacity += usage.capacity;
      totalUsed += usage.used;
      totalFree += usage.free;
    }
    visuals.push({ drive, usage });
  }
  return { drives: visuals, totalCapacity, totalUsed, totalFree };
}

export async function buildFolderVisualization(root: string): Promise<FolderVisualization> {
  const [stats, largestFolders, largestFiles, fileTypes, activity] = await Promise.all([
    intelligenceApi.folderStats(root),
    intelligenceApi.largestFolders(root, 10),
    intelligenceApi.largestFiles(root, 10),
    intelligenceApi.extensionDistribution(root),
    intelligenceApi.activitySummary(root)
  ]);
  return {
    root,
    totalSize: stats.totalSize,
    totalFiles: stats.fileCount,
    totalDirs: stats.dirCount,
    largestFolders: largestFolders.folders,
    largestFiles,
    fileTypes,
    activity,
    truncated: stats.truncated || largestFolders.truncated
  };
}
