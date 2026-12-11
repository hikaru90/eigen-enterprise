/**
 * The part of Drive's port `drive.files` Messages calls (attachments, voice clips, presence's Drive
 * items), declared by the consumer: Drive is an official module whose port types the core still owns
 * ($lib/ports/drive `DriveFilesPort`, a superset of this, structurally). When Drive publishes its port types (modules/drive/published/), this file goes and
 * Messages imports those.
 */
export type DriveActor = { kind: 'user'; userId: string } | { kind: 'agent'; id: string }

export type DriveErrorCode = 'not_found' | 'forbidden' | 'invalid' | 'too_large' | 'locked' | 'conflict' | 'unavailable' | 'upstream' | 'busy'

export type DriveItemSummary = {
  type: 'folder' | 'file'
  id: string
  name: string
  parentId: string | null
  ownerId: string
  size?: number
  mime?: string
}

export type DriveFilesPort = {
  createFolder(actor: DriveActor, parentId: string | null, name: string): Promise<DriveItemSummary>
  /** Uploads as `actor`; a name already in the folder keeps both. */
  upload(actor: DriveActor, folderId: string | null, file: { name: string; bytes: Uint8Array; mime: string | null }): Promise<DriveItemSummary>
  fileInfo(actor: DriveActor, fileId: string): Promise<{ file: DriveItemSummary }>
  readFile(actor: DriveActor, fileId: string): Promise<{ file: { mime: string }; bytes: Uint8Array }>
  folderInfo(actor: DriveActor, folderId: string): Promise<DriveItemSummary>
  /** `err`'s Drive error code, or null when `err` is not a Drive refusal. */
  errorCode(err: unknown): DriveErrorCode | null
}
