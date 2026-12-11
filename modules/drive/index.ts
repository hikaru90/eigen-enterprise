import { join } from 'node:path'
import { liveDriveAccess } from './access-port'
import { BLOB_GC_GRACE_MS, sweepUnreferencedBlobs } from './blob-gc'
import { dbDriveStore, dbEditLockStore } from './db-store'
import { createMemoryReindexHook } from './memory-reindex'
import { createDriveService, resolveMaxFileBytes, type DriveService } from './service'
import { createDriveSourceWriter, type DriveSourceWriter } from './source-writer'
import { sweepStaleStaging } from './upload-sessions'
import { blobsOf, jobsOf, memoryDocumentsOf } from 'eigen-sdk/official'
import { driveContext } from './context'

export * from './service'
export type { DriveSourceId, DriveSourceItem, DriveSourceRoot, DriveSourceWriter } from './source-writer'
export { LOCK_HEARTBEAT_MS, LOCK_TTL_MS } from './locks'
export type { ViewScope } from 'eigen-sdk/official'
export { viewMimeFor } from './preview'
export { BLOB_GC_GRACE_MS } from './blob-gc'

let live: DriveService | null = null

/**
 * The live Drive: Postgres metadata, blobs through the host's blob store (blobsOf: on disk under
 * DRIVE_STORAGE_DIR, else $EE_STATE_DIR/drive — fails loud when neither is set — or, once S3 is
 * saved, in the company's bucket), the access port.
 */
export async function driveService(env: Record<string, string | undefined> = process.env): Promise<DriveService> {
  if (live) return live
  live = createDriveService({
    store: dbDriveStore,
    blobs: blobsOf(driveContext()).driveStore(),
    access: await liveDriveAccess(),
    maxUploadBytes: resolveMaxFileBytes(env),
    locks: dbEditLockStore,
    // Queued, not run: the save answers once its blob and rows are stored (memory-reindex.ts).
    onContentSaved: createMemoryReindexHook({
      linked: async (fileId, ownerId) => memoryDocumentsOf(driveContext()).isMemoryDocument(fileId, ownerId),
      enqueue: async (input) => jobsOf(driveContext()).enqueue(input),
    }),
  })
  return live
}

let liveWriter: DriveSourceWriter | null = null

/**
 * The live system writer for read-only source folders (same store, blobs and
 * access as the live Drive). Never a tool: the composition root hands it to
 * a source plugin as its DriveSourcePort.
 */
export async function driveSourceWriter(): Promise<DriveSourceWriter> {
  if (liveWriter) return liveWriter
  liveWriter = createDriveSourceWriter({ store: dbDriveStore, blobs: blobsOf(driveContext()).driveStore(), access: await liveDriveAccess() })
  return liveWriter
}

/**
 * Removes Drive blobs nothing references that have gone untouched for the
 * grace period (blob-gc.ts). Writers never delete bytes inline, so this must
 * run periodically; nothing schedules it yet.
 */
export async function sweepDriveBlobs(now: Date = new Date()): Promise<{ removed: number }> {
  const blobs = blobsOf(driveContext())
  const swept = await sweepUnreferencedBlobs({ store: dbDriveStore, blobs: blobs.driveStore() }, new Date(now.getTime() - BLOB_GC_GRACE_MS))
  // Staged uploads a process that died mid-upload left behind (no live session is idle that long).
  const staged = await sweepStaleStaging(blobs.storageDir(), now)
  return { removed: swept.removed + staged.removed }
}

/**
 * Server start (wish e840c02c): seal every blob written before Drive sealed at
 * rest — Drive's own store and the stores under it (brand social media,
 * profile pictures, the company logo). Loud per store; see sealPlainBlobs.
 */
export async function sealDriveBlobsAtStartup(): Promise<void> {
  const blobs = blobsOf(driveContext())
  const root = blobs.storageDir()
  for (const dir of [root, join(root, 'brand-social'), join(root, 'profile'), join(root, 'company')]) {
    try {
      const r = await blobs.sealPlainBlobs(dir)
      if (r.sealed > 0) console.info('[drive-seal] sealed plain blobs at rest', { dir, sealed: r.sealed, alreadySealed: r.alreadySealed })
    } catch (err) {
      console.error('[drive-seal] sealing pass failed: this store still holds plain blobs', {
        dir,
        message: err instanceof Error ? err.message : String(err),
      })
    }
  }
}
