import type postgres from 'postgres'
import { join } from 'node:path'
import { cloudFilesFromEnv } from './cloud-files'
import {
  baseBlobStore,
  connectionFor,
  copyLocalBlobsToS3,
  driveBlobStoreFrom,
  driveStorageView,
  liveObjectsFor,
  objectPrefixOf,
  pgDriveStorageRepo,
  s3StoreFor,
  saveS3Settings,
  savedConnection,
  testS3RoundTrip,
  type DriveStorageRepo,
  type S3Connection,
} from './storage-config'
import type { ObjectStore } from './s3-store'
import { diskBlobStore, driveBlobKey, resolveDriveStorageDir, type StagingBlobStore } from './storage'

/**
 * The live wiring of Drive's storage backend (storage-config.ts): the row in
 * Postgres, the real bucket, the disk under DRIVE_STORAGE_DIR / $EE_STATE_DIR/drive.
 * The registry tools (modules/drive/storage-tools.ts) and Settings → Drive storage
 * both go through DriveStorageAdmin.
 */

async function appSqlHandle(): Promise<postgres.Sql> {
  const { appSql } = await import('$lib/server/db')
  return appSql
}

let sqlRef: postgres.Sql | null = null
function liveRepo(): DriveStorageRepo {
  const repo = pgDriveStorageRepo(() => {
    if (!sqlRef) throw new Error('drive storage: database handle not loaded')
    return sqlRef
  })
  const ready = async () => {
    sqlRef ??= await appSqlHandle()
  }
  return {
    read: async () => (await ready(), repo.read()),
    saveS3: async (v) => (await ready(), repo.saveS3(v)),
    saveCopy: async (p) => (await ready(), repo.saveCopy(p)),
  }
}

/** Drive's own blob store, backend chosen per call (local disk or the bucket). */
export function liveDriveBlobStore(env: Record<string, string | undefined> = process.env): StagingBlobStore {
  return driveBlobStoreFrom({
    repo: liveRepo(),
    env,
    localRoot: resolveDriveStorageDir(env),
    objectsFor: liveObjectsFor,
    assertStorage: async (size, isStored) => (await import('$lib/server/plan')).planGate.assertStorage(size, isStored),
  })
}

/**
 * A side area's store that follows Settings → Drive storage like Drive's own blobs: the disk under
 * `<Drive storage dir>/<area>` while local, the company's bucket under `<prefix>/<area>/` once S3
 * is saved (reads fall back to the disk). Not swept by Drive's blob GC: the area's owner deletes
 * its own bytes. Built per call site; the backend is chosen on every call.
 */
export function liveAreaBlobStore(area: string, env: Record<string, string | undefined> = process.env): StagingBlobStore {
  return driveBlobStoreFrom({
    repo: liveRepo(),
    env,
    localRoot: join(resolveDriveStorageDir(env), area),
    objectsFor: liveObjectsFor,
    area,
    assertStorage: async (size, isStored) => (await import('$lib/server/plan')).planGate.assertStorage(size, isStored),
  })
}

/**
 * A side area that never follows Settings → Drive storage (Brand's uploads, profile pictures, the logo): the disk
 * under `<Drive storage dir>/<area>`, or the hosting's bucket on a company whose files live there.
 */
export function fixedAreaBlobStore(area: string, env: Record<string, string | undefined> = process.env): StagingBlobStore {
  return baseBlobStore(env, join(resolveDriveStorageDir(env), area), area)
}

/** A side area's store through a given postgres handle (the company export). */
export function areaBlobStoreVia(sql: postgres.Sql, area: string, env: Record<string, string | undefined> = process.env): StagingBlobStore {
  return driveBlobStoreFrom({ repo: pgDriveStorageRepo(() => sql), env, localRoot: join(resolveDriveStorageDir(env), area), objectsFor: liveObjectsFor, area })
}

/** The same through a given postgres handle (the company export runs on its own). */
export function driveBlobStoreVia(sql: postgres.Sql, env: Record<string, string | undefined> = process.env): StagingBlobStore {
  return driveBlobStoreFrom({ repo: pgDriveStorageRepo(() => sql), env, localRoot: resolveDriveStorageDir(env), objectsFor: liveObjectsFor })
}

// The admin's shape lives in the official-module SDK (contracts/sdk/official/blobs.ts).
export type { DriveStorageAdmin } from '../../../../contracts/sdk/official/blobs'
import type { DriveStorageAdmin } from '../../../../contracts/sdk/official/blobs'

export function createDriveStorageAdmin(deps: {
  repo: DriveStorageRepo
  env: Record<string, string | undefined>
  localRoot: () => string
  objectsFor: (c: S3Connection) => ObjectStore | Promise<ObjectStore>
}): DriveStorageAdmin & { copyRunning(): Promise<void> | null } {
  let running: Promise<void> | null = null
  const roundTrip = async (c: S3Connection) => {
    const r = await testS3RoundTrip(await deps.objectsFor(c), objectPrefixOf(c))
    return { ...r, bucket: c.bucket }
  }
  return {
    copyRunning: () => running,
    get: async () => driveStorageView(await deps.repo.read()),
    async test(settings) {
      const c = settings ? await connectionFor(deps.repo, deps.env, settings) : savedConnection(await deps.repo.read(), deps.env)
      if (!c) throw new Error('No S3 settings are saved: Drive keeps its files on this server’s disk. Give bucket, region and keys to test.')
      return roundTrip(c)
    },
    async setS3(settings, author) {
      await roundTrip(await connectionFor(deps.repo, deps.env, settings))
      await saveS3Settings(deps.repo, deps.env, settings, author)
      return driveStorageView(await deps.repo.read())
    },
    async startCopy() {
      const row = await deps.repo.read()
      const c = savedConnection(row, deps.env)
      if (!c) throw new Error('S3 storage is not configured for Drive: save and test the S3 settings first.')
      if (cloudFilesFromEnv(deps.env)) {
        throw new Error('This company’s earlier files are kept by its hosting, not on this server’s disk, so there is nothing to copy from here. They stay where they are and stay readable; new files go to your bucket.')
      }
      if (!running) {
        const root = deps.localRoot()
        const local = diskBlobStore(root, driveBlobKey(deps.env))
        const remote = s3StoreFor(await deps.objectsFor(c), c, deps.env, root)
        // Marked running before this returns, so the status a caller reads next says so.
        await deps.repo.saveCopy({
          copyState: 'running',
          copyTotal: row!.copyTotal,
          copyCopied: 0,
          copySkipped: 0,
          copyFailed: 0,
          copyError: null,
          copyStartedAt: new Date(),
          copyFinishedAt: null,
        })
        running = copyLocalBlobsToS3({ localRoot: root, local, remote, repo: deps.repo })
          .then(() => undefined)
          .catch(async (err: unknown) => {
            const message = err instanceof Error ? err.message : String(err)
            console.error('[drive-storage] copy to S3 failed', { message })
            const now = await deps.repo.read()
            await deps.repo.saveCopy({
              copyState: 'failed',
              copyTotal: now?.copyTotal ?? 0,
              copyCopied: now?.copyCopied ?? 0,
              copySkipped: now?.copySkipped ?? 0,
              copyFailed: now?.copyFailed ?? 0,
              copyError: message,
              copyStartedAt: now?.copyStartedAt ?? null,
              copyFinishedAt: new Date(),
            })
          })
          .finally(() => {
            running = null
          })
      }
      return driveStorageView(await deps.repo.read())
    },
  }
}

let liveAdmin: DriveStorageAdmin | null = null
export function liveDriveStorageAdmin(env: Record<string, string | undefined> = process.env): DriveStorageAdmin {
  liveAdmin ??= createDriveStorageAdmin({ repo: liveRepo(), env, localRoot: () => resolveDriveStorageDir(env), objectsFor: liveObjectsFor })
  return liveAdmin
}
