export const IPC = {
  listDirectory: 'filesystem:listDirectory',
  getHomeDirectory: 'filesystem:getHomeDirectory',
  renameEntry: 'filesystem:renameEntry',
  copyEntries: 'filesystem:copyEntries',
  moveEntries: 'filesystem:moveEntries',
  deleteEntries: 'filesystem:deleteEntries',
  duplicateEntries: 'filesystem:duplicateEntries'
} as const;
