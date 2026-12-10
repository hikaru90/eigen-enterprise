/**
 * Ports Drive provides (plan/phase-module-releases.md §11): types only.
 *
 * `drive.side-files` (end of file): sealed, content-addressed file storage in an area next to
 * Drive's own files, with Drive's upload limit (Brand › Social's uploads, `brand-social`).
 *
 * `drive.source-writer`: how a source module (GitHub repos, plan/github-drive.md §5) writes its
 * read-only copies into Drive. Everything written through it is a "source item": read-only for
 * every person and agent (only sharing stays with owner/admins), visible to the whole company
 * through a view grant on the source root, excluded from archive suggestions, the git-native data
 * repo and backups.
 *
 * Items are addressed by the source's own stable keys, never by Drive ids or names: Drive has no
 * unique (parent, name), so it keeps the key → item map (`drive_source_items`). Keys are opaque
 * strings chosen by the source, e.g. `repo:123456`, `repo:123456/Overview.md`.
 */

/** The plugin id, stored as `drive_folder.source` / `drive_file.source`. */
export type DriveSourceId = string

export type DriveSourceRoot = {
  source: DriveSourceId
  /** Drive folder id of the root ("GitHub"). */
  folderId: string
  /** Name shown in the Drive rail and the path. */
  name: string
}

export type DriveSourceItem = {
  key: string
  kind: 'folder' | 'file'
  /** Drive folder or file id. */
  itemId: string
  /** The parent's key; null for items directly under the root. */
  parentKey: string | null
  /** sha256 of the file's bytes; null for folders. */
  contentSha: string | null
}

type DriveSourceItemLocation = {
  key: string
  /** The parent's key; null for items directly under the root. */
  parentKey: string | null
  name: string
}

/** One item in an atomic source-writer batch. Parents precede their children. */
export type DriveSourceBatchItem = DriveSourceItemLocation &
  (
    | { kind: 'folder' }
    | { kind: 'text'; content: string }
    | { kind: 'bytes'; bytes: Uint8Array; mime: string }
  )

export type DriveSourcePort = {
  /**
   * Creates the source's root folder on first use (with the company-wide
   * view grant) or renames it; returns it either way. Idempotent.
   */
  ensureRoot(source: DriveSourceId, name: string): Promise<DriveSourceRoot>

  /**
   * Creates or renames/moves a folder addressed by `key`. `name` must not
   * contain `/` (Drive's rule); the parent must already exist (null = root).
   * Returns the Drive folder id.
   */
  upsertFolder(source: DriveSourceId, key: string, parentKey: string | null, name: string): Promise<string>

  /**
   * Creates or updates a text file (stored as `text/markdown`, no Drive
   * revisions). Writes a blob and touches `updatedAt` only when the content's
   * sha256 differs from the stored one. Returns the file id and whether it
   * changed.
   */
  upsertText(
    source: DriveSourceId,
    key: string,
    parentKey: string | null,
    name: string,
    content: string,
  ): Promise<{ fileId: string; changed: boolean }>

  /**
   * Creates or updates a binary or text file with an explicit MIME type (no
   * Drive revisions). Content, names and parents change idempotently, exactly
   * as for upsertText.
   */
  upsertBytes(
    source: DriveSourceId,
    key: string,
    parentKey: string | null,
    name: string,
    bytes: Uint8Array,
    mime: string,
  ): Promise<{ fileId: string; changed: boolean }>

  /**
   * Creates or updates a batch in one transaction (about 500 items per sync
   * batch). Items are applied in order, so parents precede their children.
   * Any failure rolls back the whole batch.
   */
  upsertMany(source: DriveSourceId, items: DriveSourceBatchItem[]): Promise<void>

  /**
   * Deletes for good every item whose key equals `keyPrefix` or starts with
   * `keyPrefix + '/'` (derived data: nothing goes to the trash). Returns how
   * many items were removed.
   */
  remove(source: DriveSourceId, keyPrefix: string): Promise<number>

  /**
   * Items of the source (the root excluded), optionally only the item at
   * `keyPrefix` and its descendants. Used to reconcile one repo at a time.
   */
  list(source: DriveSourceId, keyPrefix?: string): Promise<DriveSourceItem[]>
}


/** `drive.source-writer`: the writer plus a scratch directory under Drive's storage. */
export type DriveSourceWriterPort = DriveSourcePort & {
  /**
   * `<Drive storage dir>/<name>`: where a source keeps temporary files (the repos sync streams
   * GitHub tarballs into `github-tarballs`). Throws when Drive storage is not configured.
   */
  scratchDir(name: string): string
}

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
