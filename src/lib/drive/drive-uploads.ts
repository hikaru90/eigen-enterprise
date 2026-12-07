import { driveApi } from './api'
import { createUploadManager, type UploadManager } from './upload-manager'
import { xhrUpload } from './upload-xhr'

/**
 * The one upload manager of this browser tab. Kept on `globalThis` under a
 * registered symbol, not in a module variable: each Drive page is its own
 * island bundle with its own copy of this file (scripts/module-build: one
 * self-contained build per page), so a module variable would give /drive and
 * /drive/folder/<id> separate queues, and an upload would vanish from view on
 * opening a folder. Browser only — never call it during a server render (one
 * process serves everyone). The number in the key goes up when the manager's
 * shape changes, so a newer page never picks up an older page's manager.
 */
export const DRIVE_UPLOADS_KEY = Symbol.for('eigen.drive.uploads/2')

export function driveUploads(): UploadManager {
  if (typeof window === 'undefined')
    throw new Error('driveUploads() runs in the browser only (uploads belong to one tab).')
  const g = globalThis as unknown as Record<symbol, UploadManager | undefined>
  g[DRIVE_UPLOADS_KEY] ??= createUploadManager({
    send: xhrUpload,
    createFolder: (parentId, name) => driveApi.createFolder(parentId, name),
    win: window,
  })
  return g[DRIVE_UPLOADS_KEY]
}
