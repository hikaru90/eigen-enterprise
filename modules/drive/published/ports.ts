// Published by Drive (plan/phase-module-repos.md): the types of its ports `drive.files` and
// `drive.side-files` (`drive.source-writer`'s are the SDK's drive-source.ts). Imports nothing; the SDK
// carries a byte copy in contracts/sdk/official/published/drive/ (published.spec).

/** Areas next to Drive's own files that another module keeps its files in (export and backup cover them). */
export type DriveSideArea = 'brand-social'

/** One area's files: sealed at rest with Drive's key, addressed by the SHA-256 of their bytes. */
export type DriveSideFileStore = {
  put(bytes: Uint8Array): Promise<{ sha256: string; size: number }>
  get(sha256: string): Promise<Uint8Array>
  remove(sha256: string): Promise<void>
}

/**
 * Areas whose files follow Settings → Drive storage (the disk, or the company's S3 bucket under
 * `<prefix>/<area>/`): `mail-assets`, the images and fonts marketing mail links to publicly.
 */
export type DriveLiveSideArea = 'mail-assets'

/** `drive.side-files`. Both throw when Drive storage (or its key) is not configured, never a default. */
export type DriveSideFilesPort = {
  /** `<Drive storage dir>/<area>` as a file store (one per area, built on first use). */
  store(area: DriveSideArea): DriveSideFileStore
  /**
   * A live area's store: like `store`, but on the backend Settings → Drive storage chose (disk or
   * the company's bucket, reads falling back to the disk), with the plan's storage limit. Drive's
   * blob sweep never touches it; the area's owner removes its own bytes.
   */
  liveStore(area: DriveLiveSideArea): DriveSideFileStore
  /** Drive's upload limit in bytes (DRIVE_MAX_UPLOAD_BYTES, else Drive's default). */
  maxUploadBytes(): number
}

/** Who acts in Drive: a person, or an agent/module by its id. */
export type DriveActor = { kind: 'user'; userId: string } | { kind: 'agent'; id: string }

/** Why Drive refused (DriveError's code). */
export type DriveErrorCode =
  | 'not_found'
  | 'forbidden'
  | 'invalid'
  | 'too_large'
  | 'locked'
  | 'conflict'
  | 'unavailable'
  | 'upstream'
  | 'busy'

/** A Drive item as the core reads it (a subset of Drive's ItemView). */
export type DriveItemSummary = {
  type: 'folder' | 'file'
  id: string
  name: string
  parentId: string | null
  ownerId: string
  size?: number
  mime?: string
}

/** One grant entry on a Drive item. */
export type DriveGrantEntry = {
  subject:
    | { kind: 'user'; userId: string }
    | { kind: 'group'; groupId: string }
    | { kind: 'company' }
  level: 'view' | 'edit' | 'manage'
}

/** A read-only source root (e.g. GitHub) as the Drive rail lists it. */
export type DriveSourceRootView = { source: string; folderId: string; name: string; href: string }

/**
 * `drive.files`: the live Drive as the core uses it: Memory's documents (Markdown files in their
 * owner's My drive), Messages' attachments and presence, and the Drive area's header (its layout
 * stays in the core so the repos page at /drive/github renders inside it). Every call runs Drive's
 * own access checks as `actor`; a refusal is a Drive error whose code `errorCode` reads.
 */
export type DriveFilesPort = {
  createDocument(
    actor: DriveActor,
    folderId: string | null,
    kind: 'md',
    name: string,
    content: string,
  ): Promise<DriveItemSummary>
  readText(actor: DriveActor, fileId: string): Promise<{ content: string }>
  writeText(actor: DriveActor, fileId: string, content: string): Promise<unknown>
  rename(actor: DriveActor, type: 'folder' | 'file', id: string, name: string): Promise<DriveItemSummary>
  setGrants(
    actor: DriveActor,
    type: 'folder' | 'file',
    id: string,
    entries: DriveGrantEntry[],
  ): Promise<unknown>
  moveToTrash(actor: DriveActor, type: 'folder' | 'file', id: string): Promise<void>
  createFolder(actor: DriveActor, parentId: string | null, name: string): Promise<DriveItemSummary>
  /** Uploads as `actor`; a name already in the folder keeps both. */
  upload(
    actor: DriveActor,
    folderId: string | null,
    file: { name: string; bytes: Uint8Array; mime: string | null },
  ): Promise<DriveItemSummary>
  fileInfo(actor: DriveActor, fileId: string): Promise<{ file: DriveItemSummary }>
  readFile(actor: DriveActor, fileId: string): Promise<{ file: { mime: string }; bytes: Uint8Array }>
  folderInfo(actor: DriveActor, folderId: string): Promise<DriveItemSummary>
  /** Bytes the company's files take on disk. */
  storageBytes(): Promise<number>
  /** The read-only source roots `actor` may open (Drive rail sections). */
  sourceRoots(actor: DriveActor): Promise<DriveSourceRootView[]>
  /**
   * Where the path of the folder or file `id` starts for `actor` (`href`: My drive `/drive`, Shared
   * with me, Messages, or a source root's folder): the rail's current section on a folder or file page.
   */
  pathRoot(actor: DriveActor, type: 'folder' | 'file', id: string): Promise<{ label: string; href: string }>
  /** `err`'s Drive error code, or null when `err` is not a Drive refusal. */
  errorCode(err: unknown): DriveErrorCode | null
}

// ── drive on the SDK (appended): the wire formats of Drive's composer endpoints ─────────────────
/**
 * A Drive folder the Messages composer offers for attachments: the wire format of
 * /api/messages/drive-folders (Drive's endpoint, read by Messages' composer).
 */
export type DriveFolderOption = {
  id: string
  name: string
  pathLabel: string
  href: string
}

/**
 * A Drive file the composer offers to share as a link (Contribute 80e2808a): the wire format of
 * /api/messages/drive-files (Drive's endpoint, read by Messages' composer).
 */
export type DriveFileOption = {
  id: string
  name: string
  mime: string
  pathLabel: string
  href: string
}
