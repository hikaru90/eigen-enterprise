import { join } from 'node:path'
import { liveDriveAccess } from './access-port'
import { BLOB_GC_GRACE_MS, sweepUnreferencedBlobs } from './blob-gc'
import { dbDriveStore, dbEditLockStore } from './db-store'
import { createMemoryReindexHook } from './memory-reindex'
import { createDriveService, resolveMaxFileBytes, type DriveService } from './service'
import { createDriveSourceWriter, type DriveSourceWriter } from './source-writer'
import { sweepStaleStaging } from './upload-sessions'
import { driveBlobKey, resolveDriveStorageDir, sealPlainBlobs } from '$lib/server/drive-files/storage'
import { liveDriveBlobStore } from '$lib/server/drive-files/live-storage'

export * from './service'
export type { DriveSourceId, DriveSourceItem, DriveSourceRoot, DriveSourceWriter } from './source-writer'
export { LOCK_HEARTBEAT_MS, LOCK_TTL_MS } from './locks'
export { driveViewSecret, mintViewToken, readViewToken, VIEW_TOKEN_TTL_MS, type ViewScope } from '$lib/server/drive-files/view-token'
export { viewMimeFor } from './preview'
export { BLOB_GC_GRACE_MS } from './blob-gc'

let live: DriveService | null = null

/**
 * The live Drive: Postgres metadata, blobs on disk under DRIVE_STORAGE_DIR (else
 * $EE_STATE_DIR/drive — fails loud when neither is set) or, once S3 is saved, in the
 * company's bucket (live-storage.ts), the access port.
 */
export async function driveService(env: Record<string, string | undefined> = process.env): Promise<DriveService> {
  if (live) return live
  live = createDriveService({
    store: dbDriveStore,
    blobs: liveDriveBlobStore(env),
    access: await liveDriveAccess(),
    maxUploadBytes: resolveMaxFileBytes(env),
    locks: dbEditLockStore,
    // Queued, not run: the save answers once its blob and rows are stored (memory-reindex.ts).
    onContentSaved: createMemoryReindexHook({
      linked: async (fileId, ownerId) => (await import('$lib/server/text-files/service')).isMemoryDocument(fileId, ownerId),
      enqueue: async (input) => (await import('$lib/server/job-queue/enqueue')).enqueueUserJob(input),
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
export async function driveSourceWriter(env: Record<string, string | undefined> = process.env): Promise<DriveSourceWriter> {
  if (liveWriter) return liveWriter
  liveWriter = createDriveSourceWriter({ store: dbDriveStore, blobs: liveDriveBlobStore(env), access: await liveDriveAccess() })
  return liveWriter
}

/**
 * Removes Drive blobs nothing references that have gone untouched for the
 * grace period (blob-gc.ts). Writers never delete bytes inline, so this must
 * run periodically; nothing schedules it yet.
 */
export async function sweepDriveBlobs(env: Record<string, string | undefined> = process.env, now: Date = new Date()): Promise<{ removed: number }> {
  const swept = await sweepUnreferencedBlobs({ store: dbDriveStore, blobs: liveDriveBlobStore(env) }, new Date(now.getTime() - BLOB_GC_GRACE_MS))
  // Staged uploads a process that died mid-upload left behind (no live session is idle that long).
  const staged = await sweepStaleStaging(resolveDriveStorageDir(env), now)
  return { removed: swept.removed + staged.removed }
}

/**
 * Server start (wish e840c02c): seal every blob written before Drive sealed at
 * rest — Drive's own store and the stores under it (brand social media,
 * profile pictures, the company logo). Loud per store; see sealPlainBlobs.
 */
export async function sealDriveBlobsAtStartup(env: Record<string, string | undefined> = process.env): Promise<void> {
  const root = resolveDriveStorageDir(env)
  const key = driveBlobKey(env)
  for (const dir of [root, join(root, 'brand-social'), join(root, 'profile'), join(root, 'company')]) {
    try {
      const r = await sealPlainBlobs(dir, key)
      if (r.sealed > 0) console.info('[drive-seal] sealed plain blobs at rest', { dir, sealed: r.sealed, alreadySealed: r.alreadySealed })
    } catch (err) {
      console.error('[drive-seal] sealing pass failed: this store still holds plain blobs', {
        dir,
        message: err instanceof Error ? err.message : String(err),
      })
    }
  }
}
