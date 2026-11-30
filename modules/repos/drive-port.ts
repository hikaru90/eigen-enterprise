// The Drive source writer's types live in the core (src/lib/ports/drive.ts, port drive.source-writer,
// plan/phase-module-releases.md §11), so Drive and repos compile against one interface.
export type {
  DriveSourceBatchItem,
  DriveSourceId,
  DriveSourceItem,
  DriveSourcePort,
  DriveSourceRoot,
} from '$lib/ports/drive'
