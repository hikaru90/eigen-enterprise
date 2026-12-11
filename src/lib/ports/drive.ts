/**
 * Ports Drive provides (plan/phase-module-releases.md §11): types only.
 *
 * `drive.side-files` (end of file): sealed, content-addressed file storage in an area next to
 * Drive's own files, with Drive's upload limit (Brand › Social's uploads, `brand-social`).
 *
 * `drive.source-writer`: how a source module (GitHub repos, plan/github-drive.md §5) writes its
 * read-only copies into Drive. Its types are a wire format between two modules, so they live in the
 * official-module SDK (contracts/sdk/official/drive-source.ts) and are re-exported here.
 */

export type {
  DriveSourceBatchItem,
  DriveSourceId,
  DriveSourceItem,
  DriveSourcePort,
  DriveSourceRoot,
  DriveSourceWriterPort,
} from '../../../contracts/sdk/official/drive-source'

// `drive.side-files` (Brand › Social's uploads, Mail's public assets): moved into the SDK with the
// source writer (contracts/sdk/official/drive-source.ts, brand on the SDK), re-exported here.
export type {
  DriveLiveSideArea,
  DriveSideArea,
  DriveSideFilesPort,
  DriveSideFileStore,
} from '../../../contracts/sdk/official/drive-source'
// `drive.files`: Drive publishes these (modules/drive/published/ports.ts); the SDK's byte copy is
// re-exported here, so the core's consumers (Memory's documents, Messages' attachments, the Drive header) read one shape.
export type {
  DriveActor,
  DriveErrorCode,
  DriveFilesPort,
  DriveGrantEntry,
  DriveItemSummary,
  DriveSourceRootView,
} from '../../../contracts/sdk/official/published/drive/ports'
