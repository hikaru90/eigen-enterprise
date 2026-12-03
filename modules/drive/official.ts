// Drive as an official module (plan/phase-module-releases.md §10, §11): built by
// scripts/module-build into modules-dist/drive/<version>/ and loaded by the core's module host.
// Its pages (/drive/…) and endpoints (/api/drive/…, /api/messages/drive-folders, /api/messages/drive-files) are routes/; the
// Drive area's layout stays in the core (src/routes/(nucleus)/drive/+layout.*) so the repos page at
// /drive/github renders inside it. Its tables stay in the core schema. It gives ports
// drive.files (Memory's documents, Messages' attachments, the Drive header), drive.source-writer
// (GitHub repos) and drive.side-files (Brand › Social); start() seals plain blobs at rest and
// provides the hourly unreferenced-blob sweep and the brain reconcile (brain-report.ts, files → the
// company brain, plan/phase-brain-wiki.md W1) as its module tick, and the brain backfill.
import { provideBrainBackfill } from '$lib/server/brain/intake/backfill'
import { provideModuleTick } from '$lib/server/job-queue/module-ticks'
import { tickDriveBlobs } from './blobs-tick'
import { tickDriveBrain } from './brain-report'
import { sealDriveBlobsAtStartup } from './index'
import { DRIVE_MODULE_ID, driveManifest } from './manifest'
import { driveFilesPort, driveSideFilesPort, driveSourceWriterPort } from './ports'
import { createDriveTools } from './tools'

let undoTick: (() => void) | null = null
let undoBackfill: (() => void) | null = null

export default {
  manifest: driveManifest,
  tools: () => createDriveTools(),
  ports: () => ({
    'drive.files': driveFilesPort(),
    'drive.source-writer': driveSourceWriterPort(),
    'drive.side-files': driveSideFilesPort(),
  }),
  start: () => {
    // Drive files are sealed at rest (wish e840c02c): seal the blobs written before that.
    void sealDriveBlobsAtStartup().catch((err: unknown) =>
      console.error('[drive-seal] startup sealing pass failed', err),
    )
    undoTick?.()
    undoTick = provideModuleTick(DRIVE_MODULE_ID, async () => {
      await tickDriveBlobs()
      await tickDriveBrain()
    })
    undoBackfill?.()
    undoBackfill = provideBrainBackfill(DRIVE_MODULE_ID, async () => {
      const { reconcileDriveBrain, liveDriveBrainDeps } = await import('./brain-report')
      const r = await reconcileDriveBrain(await liveDriveBrainDeps())
      return { file: r.upserts + r.deletes }
    })
  },
  stop: () => {
    undoTick?.()
    undoTick = null
    undoBackfill?.()
    undoBackfill = null
  },
}
