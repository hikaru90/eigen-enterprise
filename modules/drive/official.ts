// Drive as an official module (plan/phase-module-releases.md §10, §11): built by
// scripts/module-build into modules-dist/drive/<version>/ and loaded by the core's module host.
// Its pages (/drive/…) and endpoints (/api/drive/…, /api/messages/drive-folders, /api/messages/drive-files) are routes/; the
// Drive area's layout stays in the core (src/routes/(nucleus)/drive/+layout.*) so the repos page at
// /drive/github renders inside it. Its tables stay in the core schema. It reaches the core through its
// bound context (context.ts; the SDK's blobsOf, jobsOf, backgroundOf, brainIntakeOf). It gives ports
// drive.files (Memory's documents, Messages' attachments, the Drive header), drive.source-writer
// (GitHub repos) and drive.side-files (Brand › Social); start() seals plain blobs at rest and
// provides the hourly unreferenced-blob sweep and the brain reconcile (brain-report.ts, files → the
// company brain, plan/phase-brain-wiki.md W1) as its module tick, the brain backfill and the Memory
// re-index job's handler.
import { backgroundOf, brainIntakeOf, defineOfficialModule, jobsOf, type OfficialModuleContext } from 'eigen-sdk/official'
import { bindDriveContext } from './context'
import { DRIVE_MEMORY_REINDEX_JOB, runMemoryReindexJob } from './memory-reindex'
import { tickDriveBlobs } from './blobs-tick'
import { tickDriveBrain } from './brain-report'
import { sealDriveBlobsAtStartup } from './index'
import { driveManifest } from './manifest'
import { driveFilesPort, driveSideFilesPort, driveSourceWriterPort } from './ports'
import { createDriveTools } from './tools'

let undoTick: (() => void) | null = null
let undoBackfill: (() => void) | null = null
let undoReindex: (() => void) | null = null

export default defineOfficialModule({
  manifest: driveManifest,
  tools: (ctx: OfficialModuleContext) => {
    bindDriveContext(ctx)
    return createDriveTools()
  },
  ports: (ctx: OfficialModuleContext) => {
    bindDriveContext(ctx)
    return {
      'drive.files': driveFilesPort(),
      'drive.source-writer': driveSourceWriterPort(),
      'drive.side-files': driveSideFilesPort(),
    }
  },
  start: (ctx: OfficialModuleContext) => {
    bindDriveContext(ctx)
    // Drive files are sealed at rest (wish e840c02c): seal the blobs written before that.
    void sealDriveBlobsAtStartup().catch((err: unknown) =>
      console.error('[drive-seal] startup sealing pass failed', err),
    )
    undoTick?.()
    undoTick = backgroundOf(ctx).provideTick(async () => {
      await tickDriveBlobs()
      await tickDriveBrain()
    })
    undoBackfill?.()
    undoBackfill = brainIntakeOf(ctx).provideBackfill(async () => {
      const { reconcileDriveBrain, liveDriveBrainDeps } = await import('./brain-report')
      const r = await reconcileDriveBrain(await liveDriveBrainDeps())
      return { file: r.upserts + r.deletes }
    })
    // Memory re-indexes saved documents off the save's response (memory-reindex.ts).
    undoReindex?.()
    undoReindex = jobsOf(ctx).provideHandler(DRIVE_MEMORY_REINDEX_JOB, async (job) =>
      runMemoryReindexJob(job, async (fileId, ownerId) =>
        (await import('$lib/server/text-files/service')).reindexMemoryDocument(fileId, ownerId),
      ),
    )
  },
  stop: () => {
    undoTick?.()
    undoTick = null
    undoBackfill?.()
    undoBackfill = null
    undoReindex?.()
    undoReindex = null
  },
})
