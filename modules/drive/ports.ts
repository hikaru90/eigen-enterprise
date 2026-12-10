import { join } from 'node:path'
import { resolveMaxUploadBytes } from '$lib/server/drive-files/limits'
import { liveAreaBlobStore } from '$lib/server/drive-files/live-storage'
import { diskBlobStore, driveBlobKey, resolveDriveStorageDir } from '$lib/server/drive-files/storage'
import type {
  DriveFilesPort,
  DriveLiveSideArea,
  DriveSideArea,
  DriveSideFileStore,
  DriveSideFilesPort,
  DriveSourceWriterPort,
} from '$lib/ports/drive'
import { driveService, driveSourceWriter } from './index'
import { DriveError } from './service'

/**
 * Ports Drive gives other modules and the core (plan/phase-module-releases.md §11), from its
 * official.ts. All lazy: the live service is built on first use, so loading Drive touches no
 * database or disk.
 */

/**
 * `drive.source-writer`, for the GitHub repos module. scratchDir fails loud without Drive
 * storage (never a default).
 */
export function driveSourceWriterPort(): DriveSourceWriterPort {
  return {
    ensureRoot: async (...a) => (await driveSourceWriter()).ensureRoot(...a),
    upsertFolder: async (...a) => (await driveSourceWriter()).upsertFolder(...a),
    upsertText: async (...a) => (await driveSourceWriter()).upsertText(...a),
    upsertBytes: async (...a) => (await driveSourceWriter()).upsertBytes(...a),
    upsertMany: async (...a) => (await driveSourceWriter()).upsertMany(...a),
    remove: async (...a) => (await driveSourceWriter()).remove(...a),
    list: async (...a) => (await driveSourceWriter()).list(...a),
    scratchDir: (name) => join(resolveDriveStorageDir(process.env), name),
  }
}

/**
 * `drive.side-files`, for Brand › Social's uploads (<drive dir>/brand-social, like the company
 * logo). Each area's store is built on first use and kept; no storage or key → loud.
 */
export function driveSideFilesPort(
  env: Record<string, string | undefined> = process.env,
): DriveSideFilesPort {
  const stores = new Map<DriveSideArea, DriveSideFileStore>()
  const liveStores = new Map<DriveLiveSideArea, DriveSideFileStore>()
  return {
    store: (area) => {
      let store = stores.get(area)
      if (!store) {
        store = diskBlobStore(join(resolveDriveStorageDir(env), area), driveBlobKey(env))
        stores.set(area, store)
      }
      return store
    },
    liveStore: (area) => {
      let store = liveStores.get(area)
      if (!store) {
        store = liveAreaBlobStore(area, env)
        liveStores.set(area, store)
      }
      return store
    },
    maxUploadBytes: () => resolveMaxUploadBytes(env),
  }
}

/** `drive.files`: the live Drive for Memory's documents, Messages' attachments and the Drive header. */
export function driveFilesPort(): DriveFilesPort {
  return {
    createDocument: async (...a) => (await driveService()).createDocument(...a),
    readText: async (actor, fileId) => (await driveService()).readText(actor, fileId),
    writeText: async (actor, fileId, content) => (await driveService()).writeText(actor, fileId, content),
    rename: async (...a) => (await driveService()).rename(...a),
    setGrants: async (...a) => (await driveService()).setGrants(...a),
    moveToTrash: async (...a) => (await driveService()).moveToTrash(...a),
    createFolder: async (...a) => (await driveService()).createFolder(...a),
    upload: async (actor, folderId, file) =>
      (await driveService()).upload(actor, folderId, file, 'keep_both'),
    fileInfo: async (actor, fileId) => (await driveService()).fileInfo(actor, fileId),
    readFile: async (actor, fileId) => (await driveService()).readFile(actor, fileId),
    folderInfo: async (...a) => (await driveService()).folderInfo(...a),
    storageBytes: async () => (await driveService()).storageBytes(),
    sourceRoots: async (actor) => (await driveService()).sourceRoots(actor),
    pathRoot: async (...a) => (await driveService()).pathRoot(...a),
    errorCode: (err) => (err instanceof DriveError ? err.code : null),
  }
}
