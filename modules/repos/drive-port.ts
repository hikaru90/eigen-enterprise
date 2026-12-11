// The Drive source writer's types (port drive.source-writer, plan/phase-module-releases.md §11) are
// a wire format between Drive and repos, so they live in the SDK (contracts/sdk/official/drive-source.ts):
// Drive and repos compile against one interface, neither imports the other.
export type {
  DriveSourceBatchItem,
  DriveSourceId,
  DriveSourceItem,
  DriveSourcePort,
  DriveSourceRoot,
} from 'eigen-sdk/official'
