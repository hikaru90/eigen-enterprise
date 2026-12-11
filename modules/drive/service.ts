import type { AccessLevel, DriveAccessPort, Grant, GrantSubject } from './access-port'
import type { StagedBlob, StagingBlobStore } from 'eigen-sdk/official'
import type { DriveFile, DriveFolder, DriveRevision, DriveStore } from './store'
import { randomUUID } from 'node:crypto'
import { documentsOf, formatBytes, hasOfficeSignature, OFFICE_LABEL, OFFICE_MIME, OfficeNotSupportedError, READ_ONLY_OFFICE_KINDS, type OfficeKind } from 'eigen-sdk/official'
import { driveContext } from './context'
import type { ConversionLoss } from 'eigen-sdk/official/office/xlsx/convert'
import { LEVEL_RANK } from './access-port'
import { contentDateOf, contentDateReadsBytes } from './content-date'
import { holderOf, isLive, LOCK_TTL_MS, type EditLockStore, type LockHolder } from './locks'
import { diffText, DiffTooLargeError, type TextDiff } from './revision-diff'
import { isHtmlFile, isRevisioned, isTextDocument, isTextFile, mimeFor, officeKind } from './preview'
import {
  SNAPSHOT_MAX_BYTES,
  SNAPSHOT_MAX_FILES,
  SNAPSHOT_SKIP_DIRS,
  webAppOf,
  type WebApp,
} from './web-app'

/** One file of a folder snapshot (snapshotFiles): its path below the folder, and how to read its bytes. */
export type SnapshotFile = {
  path: string
  size: number
  sha256: string
  mtime: Date
  read: () => Promise<Uint8Array>
}

/**
 * Drive: folders and files, sharing, trash and text revisions. Every read and
 * write checks access first, server side, and fails closed:
 * - the access contract decides (owner/admin always manage; grants on the
 *   item or a folder above it, via user, group or the whole company); a
 *   person who creates an item gets manage on it (initializeGrants), so the
 *   creator of a folder manages everything later put inside it;
 * - an item the actor can't view is "not found" (its existence is not leaked);
 *   one they can view but not change is "forbidden".
 * The agent (an `agent` actor) acts with admin rights, like the members.*
 * tools; its writes go through the kernel's approval gate.
 *
 * Archive (migration 0126) is a state, not a place: an archived item stays in
 * its folder with its sharing, leaves the normal listings (a folder's
 * contents, My drive, Shared with me, Messages), and shows in the Archived
 * view, in search (marked) and when opened directly. Whoever can edit an item
 * can archive and unarchive it.
 *
 * Source folders (migration 0133, plan/github-drive.md §5) are read-only
 * copies a source plugin writes through the system writer (source-writer.ts):
 * nobody edits them, the agent included; owner and admins can still share
 * them. They have their own rail section (named by their root folder) and
 * stay out of Shared with me and archive suggestions.
 */

export type Actor = { kind: 'user'; userId: string } | { kind: 'agent'; id: string }
export type ItemType = 'folder' | 'file'

export class DriveError extends Error {
  constructor(
    /**
     * `unavailable`: no AI provider for the company, or no ee to run an app on;
     * `upstream`: the provider failed or answered unreadably; `busy`: another
     * app preview is running (app-preview.ts AppBusyError); `conflict`: an
     * upload's name is already taken in its folder (UploadConflictError).
     */
    readonly code:
      | 'not_found'
      | 'forbidden'
      | 'invalid'
      | 'too_large'
      | 'locked'
      | 'conflict'
      | 'unavailable'
      | 'upstream'
      | 'busy',
    message: string,
    /** For `locked`: who holds the edit lock now. */
    readonly holder?: LockHolder & { name: string },
    options?: { cause?: unknown },
  ) {
    super(message, options)
  }
}

/** What New → Document / Table / Spreadsheet (drive.create_document) makes. */
export const DOCUMENT_KINDS = ['md', 'csv', 'xlsx'] as const
export type DocumentKind = (typeof DOCUMENT_KINDS)[number]
const UNTITLED: Record<DocumentKind, string> = {
  md: 'Untitled document',
  csv: 'Untitled table',
  xlsx: 'Untitled spreadsheet',
}

/**
 * What an upload does when its folder already holds a file of that name:
 * `replace` gives the existing file the upload as a new revision (the old
 * content stays restorable), `keep_both` adds it as “name (2).ext”, `fail`
 * refuses with an UploadConflictError naming the existing file.
 */
export const ON_CONFLICT = ['replace', 'keep_both', 'fail'] as const
export type OnConflict = (typeof ON_CONFLICT)[number]
/** What an upload did: a new file, a new revision of the file of that name, or a new file next to it. */
export type UploadOutcome = 'created' | 'replaced' | 'kept_both'

/** An upload under `fail` whose name is taken: `existing` is the file there now. */
export class UploadConflictError extends DriveError {
  constructor(
    message: string,
    readonly existing: ItemView,
  ) {
    super('conflict', message)
  }
}

/**
 * What drive.upload stores: the bytes, or bytes already streamed to disk
 * (`staged`, the HTTP upload: memory stays flat whatever the file's size).
 * A staged upload is always committed or discarded by the time upload returns.
 */
export type UploadFile = { name: string; mime: string | null } & ({ bytes: Uint8Array } | { staged: StagedBlob })
/** A file's new content: its bytes, or bytes staged on disk. */
type Content = Uint8Array | StagedBlob
const sizeOf = (c: Content) => (c instanceof Uint8Array ? c.byteLength : c.size)
/** The largest image or PDF read whole for the date it records (memory stays flat for bigger uploads). */
export const CONTENT_DATE_MAX_BYTES = 256 * 1024 * 1024

export type DriveDeps = {
  store: DriveStore
  blobs: StagingBlobStore
  access: DriveAccessPort
  maxUploadBytes: number
  /** Edit locks (W-6): one editor session per Markdown/CSV file. */
  locks: EditLockStore
  lockTtlMs?: number
  now?: () => Date
  /** Told after a file's content was saved (Memory re-indexes its documents, src/lib/server/text-files). */
  onContentSaved?: (file: { id: string; ownerId: string; sha256: string }) => Promise<void>
  /** An office file's text (the core's readers, documentsOf(ctx).extractText); else the bound context's. */
  extractText?: (kind: OfficeKind, bytes: Uint8Array) => Promise<string>
}

/** What an editor session learns about a file's edit lock. */
export type LockView =
  | { state: 'held'; since: Date }
  | { state: 'locked'; holder: LockHolder & { name: string } }
  | { state: 'free' }

export type ItemView = {
  type: ItemType
  id: string
  name: string
  parentId: string | null
  ownerId: string
  updatedAt: Date
  trashedAt: Date | null
  /** Set when this item itself is archived (by: a member id or the agent's id). */
  archivedAt: Date | null
  archivedBy: string | null
  /** Search results only: archived itself, or inside an archived folder the actor can open. */
  inArchive?: boolean
  size?: number
  mime?: string
  /**
   * Files: when the file is from — the date it records about itself (a photo
   * taken, a PDF created), else when it was uploaded (or added by a source).
   */
  dated?: ItemDated
  /** What the actor may do with it (set on listings; the server checks again on every act). */
  canEdit?: boolean
  canManage?: boolean
}

/** Where an item in the unified Drive overview comes from. */
export type DriveOrigin = 'mine' | 'shared' | 'messages' | 'source'
/** One row of the unified Drive overview (`listOverview`), tagged with its origin. */
export type OverviewItemView = ItemView & { origin: DriveOrigin; originLabel: string }

/** When a file is from, and what kind of date that is (see ItemView.dated). */
export type ItemDated = { at: Date; kind: 'taken' | 'created' | 'uploaded' | 'added' }

/**
 * A listing row's owner and sharing state (see describeItems); `readOnlyFrom`
 * names the source (its root folder's name) a read-only source item comes from.
 */
export type ItemDescription = {
  ownerName: string | null
  shared: boolean | null
  readOnlyFrom: string | null
}

/** A source's root folder as the Drive rail lists it (its own section). */
export type SourceRootView = { source: string; folderId: string; name: string; href: string }

export type Crumb = { id: string; name: string }
/** Where a path starts: "My drive", "Shared with me" or "Messages" (a conversation's attachment folder). */
export type PathRoot = { label: string; href: string }

/** One folder's archived items as the Archived view shows them (see `archived`). */
export type ArchiveGroup = {
  key: string
  /** The folder they are in, when the actor can open it (null: the top level, or a folder they can't see). */
  folder: Crumb | null
  root: PathRoot
  path: Crumb[]
  items: Array<ItemView & { archivedByName: string | null }>
}

/** A file "suggest what to archive" may put to the model: plain facts only. */
export type ArchiveCandidate = {
  file: ItemView
  createdAt: Date
  root: PathRoot
  path: Crumb[]
  /** The folder it is in: how many live files sit there, and when the newest of them changed. */
  folder: { files: number; newestChange: Date }
}

/** A folder "sort loose files into folders" may suggest: its path and a few names of what is in it. */
export type FolderSortTarget = { folder: ItemView; path: string; files: number; sample: string[] }

/** A batch archive/unarchive names items by type and id; each one it couldn't do gets a plain sentence. */
export type ItemRef = { type: ItemType; id: string }
export type BatchError = ItemRef & { error: string }

/** One key per grant subject (a person, a group, or everyone). */
const subjectKey = (s: GrantSubject) =>
  s.kind === 'user' ? `u:${s.userId}` : s.kind === 'group' ? `g:${s.groupId}` : 'c'

/** The owner id of the folders Messages keeps attachments in (its system actor). */
export const MESSAGES_SYSTEM_OWNER = 'messages'
/** The brain's Drive reader (brain-report.ts): reads file text for the intake, audience from the grants. */
export const BRAIN_SYSTEM_READER = 'brain'

/** A revision as listed: `restoredFrom` names the earlier revision a restore brought back. */
export type ListedRevision = DriveRevision & {
  restoredFrom?: { id: string; authorId: string; createdAt: Date }
}

/**
 * Revisions as people see them (newest first): the empty first version of a
 * new document is not history worth restoring (older data still has one), and
 * a revision whose content equals an earlier, non-adjacent one is a restore of it.
 */
export function presentRevisions(revs: DriveRevision[]): ListedRevision[] {
  const list = revs.length > 0 && revs[revs.length - 1]!.size === 0 ? revs.slice(0, -1) : revs
  return list.map((r, i) => {
    const from = list.slice(i + 2).find((o) => o.sha256 === r.sha256)
    return from
      ? { ...r, restoredFrom: { id: from.id, authorId: from.authorId, createdAt: from.createdAt } }
      : r
  })
}

// The upload limit is the SDK's (Messages' composer reads it too; core re-exports it): drive-source.ts.
export { DEFAULT_MAX_FILE_BYTES, DEFAULT_MAX_UPLOAD_BYTES, formatBytes, resolveMaxFileBytes, resolveMaxUploadBytes } from 'eigen-sdk/official'


function cleanName(raw: string): string {
  const name = raw.trim()
  if (!name) throw new DriveError('invalid', 'Give it a name.')
  if (name.length > 255)
    throw new DriveError('invalid', 'That name is too long (255 characters at most).')
  if (/[/\\]/.test(name) || name === '.' || name === '..')
    throw new DriveError('invalid', 'A name can’t contain / or \\.')
  return name
}

const folderView = (f: DriveFolder): ItemView => ({
  type: 'folder',
  id: f.id,
  name: f.name,
  parentId: f.parentId,
  ownerId: f.ownerId,
  updatedAt: f.updatedAt,
  trashedAt: f.trashedAt,
  archivedAt: f.archivedAt,
  archivedBy: f.archivedBy,
})
const fileView = (f: DriveFile): ItemView => ({
  type: 'file',
  id: f.id,
  name: f.name,
  parentId: f.folderId,
  ownerId: f.ownerId,
  updatedAt: f.updatedAt,
  trashedAt: f.trashedAt,
  archivedAt: f.archivedAt,
  archivedBy: f.archivedBy,
  size: f.size,
  mime: f.mime,
  dated: datedOf(f),
})
function datedOf(f: DriveFile): ItemDated {
  if (f.contentDate && f.contentDateKind) return { at: f.contentDate, kind: f.contentDateKind }
  return { at: f.createdAt, kind: f.source === null ? 'uploaded' : 'added' }
}
const byName = (a: ItemView, b: ItemView) => a.name.localeCompare(b.name)

const NAME_MAX = 255

/**
 * The first “base (n).ext” (n ≥ 2) not in `taken`: the extension is what
 * follows the last dot (none for “README” or “.env”), a “ (n)” already at the
 * end of the base is counted on from, and the base is shortened so the name
 * stays within NAME_MAX.
 */
/**
 * What every keepBothName candidate for `name` starts with: its base,
 * shortened as far as keepBothName may shorten it. Upload looks up only the
 * names with this prefix.
 */
export function keepBothPrefixOf(name: string): string {
  const { ext, base } = keepBothParts(name)
  // keepBothName keeps at least NAME_MAX - " (n)ext".length characters; n below 10^9 is plenty.
  return base.slice(0, Math.max(1, NAME_MAX - ` (999999999)${ext}`.length))
}

function keepBothParts(name: string): { base: string; ext: string } {
  const dot = name.lastIndexOf('.')
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, '']
  const numbered = / \((\d+)\)$/.exec(stem)
  return { base: numbered ? stem.slice(0, numbered.index) : stem, ext }
}

export function keepBothName(name: string, taken: ReadonlySet<string>): string {
  const { base, ext } = keepBothParts(name)
  for (let n = 2; ; n++) {
    const tail = ` (${n})${ext}`
    const candidate = `${base.slice(0, Math.max(1, NAME_MAX - tail.length))}${tail}`
    if (!taken.has(candidate)) return candidate
  }
}

export function createDriveService(deps: DriveDeps) {
  const { store, blobs, access, locks } = deps
  const extractOfficeText = deps.extractText ?? ((kind: OfficeKind, bytes: Uint8Array) => documentsOf(driveContext()).extractText(kind, bytes))
  const now = deps.now ?? (() => new Date())
  const lockTtl = deps.lockTtlMs ?? LOCK_TTL_MS

  async function personName(userId: string): Promise<string> {
    const p = (await access.shareTargets()).people.find((x) => x.id === userId)
    return p ? p.name || p.email : 'Someone'
  }
  async function namedHolder(lock: Parameters<typeof holderOf>[0]) {
    return { ...holderOf(lock), name: await personName(lock.userId) }
  }

  async function requireEditable(actor: Actor, id: string): Promise<DriveFile> {
    const file = await requireFile(actor, id, 'edit')
    if (!isRevisioned(file.name))
      throw new DriveError(
        'invalid',
        `Only documents, tables, PDF, Word and PowerPoint files are edited in place; “${file.name}” is not one.`,
      )
    return file
  }

  /**
   * Stores `bytes` as the file's content and its newest revision. One
   * revision per editing session: saves under the same edit lock fold into
   * the revision that session started (a take-over, a new session after the
   * lock was let go, or a restore starts a new one).
   */
  async function saveContent(
    actor: Actor,
    file: DriveFile,
    bytes: Content,
    sessionId: string | undefined,
  ): Promise<{ file: ItemView; revision: DriveRevision }> {
    await requireWriteTurn(actor, file.id, sessionId)
    if (sizeOf(bytes) > deps.maxUploadBytes)
      throw new DriveError(
        'too_large',
        `That is ${formatBytes(sizeOf(bytes))}; files can be at most ${formatBytes(deps.maxUploadBytes)}.`,
      )
    // Keeping revisions switched off (setKeepRevisions): the save replaces the newest revision.
    const off = await store.revisionsOff(file.id)
    // A file from before its format kept history: its current content becomes the first revision, so the save can be undone.
    if (!off && file.size > 0 && (await store.listRevisions(file.id)).length === 0) {
      await store.insertRevision({
        id: randomUUID(),
        fileId: file.id,
        sha256: file.sha256,
        size: file.size,
        authorId: file.ownerId,
        createdAt: file.updatedAt,
      })
    }
    const blob = await storeContent(bytes)
    const at = now()
    await store.updateFile(file.id, { sha256: blob.sha256, size: blob.size, updatedAt: at })
    const ongoing = off
      ? ((await store.listRevisions(file.id))[0] ?? null)
      : sessionId
        ? await sessionRevision(actor, file.id, sessionId)
        : null
    let revision: DriveRevision
    if (ongoing) {
      await store.updateRevision(ongoing.id, {
        sha256: blob.sha256,
        size: blob.size,
        createdAt: at,
      })
      revision = { ...ongoing, sha256: blob.sha256, size: blob.size, createdAt: at }
    } else revision = await storeRevision(file.id, blob.sha256, blob.size, actor, at)
    // Only queues follow-up work (the live hook queues Memory's re-index): the save answers once blob and rows are stored.
    if (deps.onContentSaved) await deps.onContentSaved({ id: file.id, ownerId: file.ownerId, sha256: blob.sha256 })
    return { file: await view('file', file.id), revision }
  }

  /**
   * A write must not cut across someone else's editing session. With a
   * session id the writer must hold the lock (or reclaim a stale/free one);
   * without one (the agent, API calls) the file must not be locked by a
   * live session.
   */
  async function requireWriteTurn(
    actor: Actor,
    fileId: string,
    sessionId: string | undefined,
  ): Promise<void> {
    const at = now()
    const cur = await locks.get(fileId)
    if (sessionId) {
      if (cur && cur.sessionId === sessionId) {
        if (await locks.touch(fileId, sessionId, at)) return
      } else if (!isLive(cur, at, lockTtl)) {
        const got = await locks.claim(
          { fileId, userId: ownerIdOf(actor), sessionId, acquiredAt: at, heartbeatAt: at },
          { staleBefore: new Date(at.getTime() - lockTtl), force: false },
        )
        if (got.sessionId === sessionId) return
      }
      const now2 = await locks.get(fileId)
      const holder = now2 ? await namedHolder(now2) : undefined
      throw new DriveError(
        'locked',
        `${holder?.name ?? 'Someone'} took over editing; your changes were not saved.`,
        holder,
      )
    }
    if (isLive(cur, at, lockTtl)) {
      const holder = await namedHolder(cur)
      throw new DriveError(
        'locked',
        `${holder.name} is editing this file right now; try again when they are done.`,
        holder,
      )
    }
  }

  /** The folders above a parent id, nearest first (the parent itself included). */
  async function chainFrom(parentId: string | null): Promise<DriveFolder[]> {
    const out: DriveFolder[] = []
    const seen = new Set<string>()
    let id = parentId
    while (id) {
      if (seen.has(id)) throw new Error(`drive folder cycle at ${id}`)
      seen.add(id)
      const f = await store.getFolder(id)
      if (!f) throw new Error(`drive folder ${id} is missing from its child's chain`)
      out.push(f)
      id = f.parentId
    }
    return out
  }

  async function load(type: ItemType, id: string): Promise<DriveFolder | DriveFile | null> {
    return type === 'folder' ? store.getFolder(id) : store.getFile(id)
  }
  const parentOf = (item: DriveFolder | DriveFile) =>
    'parentId' in item ? item.parentId : item.folderId

  /**
   * The source root an item belongs to (itself, or the top of its chain), or
   * null for what people make. `chain` is nearest first. Source roots are
   * top-level folders, so the root is the chain's last folder.
   */
  function sourceRootOf(
    item: DriveFolder | DriveFile,
    chain: readonly DriveFolder[],
  ): DriveFolder | null {
    const top = chain[chain.length - 1] ?? item
    if (top.source !== null && 'parentId' in top && top.parentId === null) return top
    if (item.source !== null || chain.some((f) => f.source !== null))
      throw new Error(`drive ${item.id} is a source item outside its source's root`)
    return null
  }

  const readOnlyMessage = (root: DriveFolder) =>
    `This comes from ${root.name} and is read-only here. Change it on ${root.name}.`

  /**
   * Source items are read-only for everyone, the agent included (checked
   * before its bypass): no edit at all; manage stays (sharing, for the owner
   * and admins); the access contract decides the rest.
   */
  async function allows(
    actor: Actor,
    type: ItemType,
    item: DriveFolder | DriveFile,
    level: AccessLevel,
  ): Promise<boolean> {
    const chain = await chainFrom(parentOf(item))
    if (level === 'edit' && sourceRootOf(item, chain)) return false
    if (actor.kind === 'agent') return agentReaches(actor, [chainIds(type, item, chain)])
      .then((open) => open[0]!)
    return access.canAccess(
      actor.userId,
      { resourceType: type, resourceId: item.id, folderChain: chain.map((f) => f.id) },
      level,
    )
  }

  /** Loads an item the actor holds `level` on; trashed items only when `trashed` is set. */
  async function requireItem(
    actor: Actor,
    type: ItemType,
    id: string,
    level: AccessLevel,
    opts: { trashed?: boolean } = {},
  ) {
    const item = await load(type, id)
    if (!item || !(await allows(actor, type, item, 'view')))
      throw new DriveError('not_found', `No such ${type}.`)
    if (!opts.trashed && (item.trashedAt || (await inTrash(parentOf(item)))))
      throw new DriveError('not_found', `That ${type} is in the trash.`)
    if (level === 'edit') {
      const root = sourceRootOf(item, await chainFrom(parentOf(item)))
      if (root) throw new DriveError('forbidden', readOnlyMessage(root))
    }
    if (level !== 'view' && !(await allows(actor, type, item, level))) {
      throw new DriveError(
        'forbidden',
        level === 'manage'
          ? `You can’t manage this ${type}.`
          : `You can view this ${type} but not change it.`,
      )
    }
    return item
  }

  async function inTrash(parentId: string | null): Promise<boolean> {
    return (await chainFrom(parentId)).some((f) => f.trashedAt !== null)
  }

  /*
   * Listings decide for many items at once, with exactly the rules of
   * allows/inTrash above: the folders above all of them are read in one go
   * (foldersWithAncestors), and the actor's level on each item, with its
   * chain, in one access read (access.levels). A listing is then a handful
   * of reads however many items it holds.
   */
  type Entry = { type: ItemType; item: DriveFolder | DriveFile }
  type Rights = { chain: DriveFolder[]; can: (level: AccessLevel) => boolean }

  /** These folders and every folder above them, by id, in one read. */
  async function folderMapFor(folderIds: ReadonlyArray<string | null>): Promise<Map<string, DriveFolder>> {
    const ids = [...new Set(folderIds.filter((id): id is string => id !== null))]
    const map = new Map<string, DriveFolder>()
    if (ids.length > 0) for (const f of await store.foldersWithAncestors(ids)) map.set(f.id, f)
    return map
  }

  /** chainFrom over a folder map: the same folders in the same order, the same failures. */
  function chainIn(map: ReadonlyMap<string, DriveFolder>, parentId: string | null): DriveFolder[] {
    const out: DriveFolder[] = []
    const seen = new Set<string>()
    let id = parentId
    while (id) {
      if (seen.has(id)) throw new Error(`drive folder cycle at ${id}`)
      seen.add(id)
      const f = map.get(id)
      if (!f) throw new Error(`drive folder ${id} is missing from its child's chain`)
      out.push(f)
      id = f.parentId
    }
    return out
  }

  /** The participant-only folders a check looks at: the item itself when it is a folder, then its chain. */
  function chainIds(type: ItemType, item: DriveFolder | DriveFile, chain: readonly DriveFolder[]): string[] {
    return [...(type === 'folder' ? [item.id] : []), ...chain.map((f) => f.id)]
  }

  /**
   * Whether an agent reaches each item (given as chainIds). Agents manage all of Drive, except
   * a participant-only folder (a DM's attachments, owner 2026-12-09): no agent opens those, save
   * the two system writers that keep them, Messages (creates the folder) and the brain (reads
   * the text into the intake with the participants as the audience, brain-report.ts).
   */
  async function agentReaches(actor: Extract<Actor, { kind: 'agent' }>, idsEach: readonly string[][]): Promise<boolean[]> {
    if (actor.id === MESSAGES_SYSTEM_OWNER || actor.id === BRAIN_SYSTEM_READER) return idsEach.map(() => true)
    const all = [...new Set(idsEach.flat())]
    const closed = all.length === 0 ? new Set<string>() : await access.participantOnlyFolders(all)
    return idsEach.map((ids) => !ids.some((id) => closed.has(id)))
  }

  /** What `allows` answers for each entry (and its chain), with the chains and levels read once for all. */
  async function rightsEach(actor: Actor, entries: readonly Entry[], known?: ReadonlyMap<string, DriveFolder>): Promise<Rights[]> {
    if (entries.length === 0) return []
    const map = known ?? (await folderMapFor(entries.map((e) => parentOf(e.item))))
    const chains = entries.map((e) => chainIn(map, parentOf(e.item)))
    let levels: Array<AccessLevel | null>
    if (actor.kind === 'agent') {
      const open = await agentReaches(actor, entries.map((e, i) => chainIds(e.type, e.item, chains[i]!)))
      levels = open.map((o) => (o ? 'manage' : null))
    }
    else {
      const got = await access.levels(
        actor.userId,
        entries.map((e, i) => ({ resourceType: e.type, resourceId: e.item.id, folderChain: chains[i]!.map((f) => f.id) })),
      )
      levels = entries.map((e) => got.get(`${e.type}:${e.item.id}`) ?? null)
    }
    return entries.map((e, i) => {
      const chain = chains[i]!
      const have = levels[i]!
      return {
        chain,
        can: (level: AccessLevel) => {
          if (level === 'edit' && sourceRootOf(e.item, chain)) return false
          return have !== null && LEVEL_RANK[have] >= LEVEL_RANK[level]
        },
      }
    })
  }

  /** For each parent id: the nearest archived folder from it up that the actor can open (archivedAbove for many). */
  async function archivedAboveEach(actor: Actor, parentIds: ReadonlyArray<string | null>): Promise<Array<Crumb | null>> {
    const map = await folderMapFor(parentIds)
    const chains = parentIds.map((id) => chainIn(map, id))
    const archived = [...new Map(chains.flat().filter((f) => f.archivedAt).map((f) => [f.id, f])).values()]
    const rights = await rightsEach(actor, archived.map((item) => ({ type: 'folder' as const, item })), map)
    const open = new Set(archived.filter((_, i) => rights[i]!.can('view')).map((f) => f.id))
    return chains.map((chain) => {
      const f = chain.find((c) => c.archivedAt && open.has(c.id))
      return f ? { id: f.id, name: f.name } : null
    })
  }

  async function requireFolder(actor: Actor, id: string, level: AccessLevel): Promise<DriveFolder> {
    return (await requireItem(actor, 'folder', id, level)) as DriveFolder
  }
  async function requireFile(actor: Actor, id: string, level: AccessLevel): Promise<DriveFile> {
    return (await requireItem(actor, 'file', id, level)) as DriveFile
  }

  /** Where new items may go: the top level (each person's own My drive) or a folder they can edit. */
  async function requireTarget(actor: Actor, folderId: string | null): Promise<void> {
    if (folderId !== null) await requireFolder(actor, folderId, 'edit')
  }

  const ownerIdOf = (actor: Actor) => (actor.kind === 'user' ? actor.userId : actor.id)

  const MY_DRIVE: PathRoot = { label: 'My drive', href: '/drive' }
  const SHARED: PathRoot = { label: 'Shared with me', href: '/drive/shared' }
  const MESSAGES: PathRoot = { label: 'Messages', href: '/messages' }
  /** A source folder's tree starts at its root folder (named by the source, e.g. "GitHub"). */
  const sourcePathRoot = (root: DriveFolder): PathRoot => ({
    label: root.name,
    href: `/drive/folder/${root.id}`,
  })

  /**
   * The path to an item as the actor may see it: ancestors they can't open
   * are left out, and the root names whose tree it is — "My drive" only for
   * the actor's own, "Messages" for conversation attachments, else
   * "Shared with me".
   */
  async function pathFor(
    actor: Actor,
    chain: DriveFolder[],
    item: DriveFolder | DriveFile,
  ): Promise<{ root: PathRoot; path: Crumb[] }> {
    const opens = await rightsEach(actor, chain.map((item) => ({ type: 'folder' as const, item })))
    let start = 0
    while (start < chain.length && !opens[start]!.can('view')) start++
    let visibleChain = chain.slice(start)
    const top = visibleChain[0] ?? item
    let root: PathRoot
    const source = sourceRootOf(item, [...chain].reverse())
    if (source && (source.id === item.id || visibleChain[0]?.id === source.id)) {
      // A source folder is its own rail section; its root is the root crumb, not a step after it.
      // (Shared below a root the actor can't open, it reads as "Shared with me".)
      root = sourcePathRoot(source)
      if (visibleChain[0]?.id === source.id) visibleChain = visibleChain.slice(1)
    } else if (top.ownerId === MESSAGES_SYSTEM_OWNER) {
      root = MESSAGES
      // The "Messages" folder itself is the root crumb, not a step after it.
      if (visibleChain[0] && visibleChain[0].parentId === null) visibleChain = visibleChain.slice(1)
    } else
      root =
        actor.kind === 'user' && top.ownerId === actor.userId
          ? MY_DRIVE
          : actor.kind === 'agent'
            ? MY_DRIVE
            : SHARED
    return { root, path: visibleChain.map((f) => ({ id: f.id, name: f.name })) }
  }

  /** The revision this editor session already started (same lock tenure, same author, not a restore), if any. */
  async function sessionRevision(
    actor: Actor,
    fileId: string,
    sessionId: string,
  ): Promise<DriveRevision | null> {
    const lock = await locks.get(fileId)
    if (!lock || lock.sessionId !== sessionId) return null
    const revs = presentRevisions(await store.listRevisions(fileId))
    const latest = revs[0]
    if (!latest || latest.restoredFrom || latest.authorId !== ownerIdOf(actor)) return null
    return latest.createdAt.getTime() >= lock.acquiredAt.getTime() ? latest : null
  }

  async function storeRevision(
    fileId: string,
    sha256: string,
    size: number,
    actor: Actor,
    at: Date,
  ): Promise<DriveRevision> {
    const rev: DriveRevision = {
      id: randomUUID(),
      fileId,
      sha256,
      size,
      authorId: ownerIdOf(actor),
      createdAt: at,
    }
    await store.insertRevision(rev)
    return rev
  }

  async function addFile(
    actor: Actor,
    folderId: string | null,
    rawName: string,
    bytes: Uint8Array,
    mime: string | null,
  ): Promise<DriveFile> {
    await requireTarget(actor, folderId)
    return insertNewFile(actor, folderId, cleanName(rawName), bytes, mime)
  }

  /** addFile once the caller has checked the target (requireTarget) and cleaned the name: upload checks it once, not twice. */
  async function insertNewFile(
    actor: Actor,
    folderId: string | null,
    name: string,
    bytes: Content,
    mime: string | null,
  ): Promise<DriveFile> {
    if (sizeOf(bytes) > deps.maxUploadBytes) {
      throw new DriveError(
        'too_large',
        `“${name}” is ${formatBytes(sizeOf(bytes))}; files can be at most ${formatBytes(deps.maxUploadBytes)}.`,
      )
    }
    const type = mimeFor(name, mime)
    // Read before storing: staged bytes are read from their staging file, which commit moves away.
    const recorded = await recordedDate(bytes, type)
    const blob = await storeContent(bytes)
    const at = now()
    const file: DriveFile = {
      id: randomUUID(),
      folderId,
      name,
      ownerId: ownerIdOf(actor),
      mime: type,
      size: blob.size,
      sha256: blob.sha256,
      createdAt: at,
      updatedAt: at,
      trashedAt: null,
      archivedAt: null,
      archivedBy: null,
      source: null,
      contentDate: recorded?.at ?? null,
      contentDateKind: recorded?.kind ?? null,
    }
    await store.insertFile(file)
    await grantCreator(actor, 'file', file.id)
    // A new empty document has no history yet: its first revision is its first save.
    if (isRevisioned(name) && blob.size > 0)
      await storeRevision(file.id, blob.sha256, blob.size, actor, at)
    return file
  }

  /** drive.upload once the content is known (bytes or staged). */
  async function uploadContent(
    actor: Actor,
    folderId: string | null,
    rawName: string,
    bytes: Content,
    mime: string | null,
    onConflict: OnConflict,
  ): Promise<ItemView & { outcome: UploadOutcome }> {
    const name = cleanName(rawName)
    await requireTarget(actor, folderId)
    // Only the files that could clash, looked up by name (keep_both: also every “base (n).ext”).
    const owner = folderId === null ? ownerIdOf(actor) : null
    const keepBothPrefix = onConflict === 'keep_both' ? keepBothPrefixOf(name) : undefined
    const candidates = await store.liveFilesNamed(folderId, owner, name, keepBothPrefix)
    const same = candidates.filter((f) => f.name === name)
    if (same.length === 0)
      return {
        ...fileView(await insertNewFile(actor, folderId, name, bytes, mime)),
        outcome: 'created',
      }
    const where = folderId === null ? MY_DRIVE.label : (await store.getFolder(folderId))!.name
    if (onConflict === 'keep_both') {
      const free = keepBothName(name, new Set(candidates.map((f) => f.name)))
      return {
        ...fileView(await insertNewFile(actor, folderId, free, bytes, mime)),
        outcome: 'kept_both',
      }
    }
    if (same.length > 1)
      throw new DriveError(
        'invalid',
        `There are ${same.length} files named “${name}” in ${where}; rename one so it is clear which to replace.`,
      )
    const existing = same[0]!
    if (onConflict === 'fail')
      throw new UploadConflictError(`“${name}” already exists in ${where}.`, fileView(existing))
    const target = await requireFile(actor, existing.id, 'edit')
    // The upload's own type and recorded date now describe the file (read before the bytes are stored, as above).
    const type = mimeFor(name, mime)
    const recorded = await recordedDate(bytes, type)
    await saveContent(actor, target, bytes, undefined)
    await store.updateFile(target.id, {
      mime: type,
      contentDate: recorded?.at ?? null,
      contentDateKind: recorded?.kind ?? null,
    })
    return { ...(await view('file', target.id)), outcome: 'replaced' }
  }

  /** Stores new content: bytes are put, staged bytes committed (streamed, never all in memory). */
  async function storeContent(content: Content): Promise<{ sha256: string; size: number }> {
    if (content instanceof Uint8Array) return blobs.put(content)
    await content.commit()
    return { sha256: content.sha256, size: content.size }
  }

  /** The date the content records about itself; only photos and PDFs are read (a staged CAD file never is). */
  async function recordedDate(content: Content, type: string) {
    if (!contentDateReadsBytes(type)) return null
    // Reading means every byte in memory: a multi-GB scan or PDF (now uploadable in parts) is not read for its date.
    if (sizeOf(content) > CONTENT_DATE_MAX_BYTES) return null
    return contentDateOf(content instanceof Uint8Array ? content : await content.read(), type)
  }

  /** The person who creates an item manages it (the agent's items are managed by the owner and admins). */
  async function grantCreator(actor: Actor, type: ItemType, id: string): Promise<void> {
    if (actor.kind !== 'user') return
    await access.initializeGrants(actor.userId, type, id, [
      {
        resourceType: type,
        resourceId: id,
        subject: { kind: 'user', userId: actor.userId },
        level: 'manage',
      },
    ])
  }

  async function dropBlobIfUnused(sha: string): Promise<void> {
    if (!(await store.blobInUse(sha))) await blobs.remove(sha)
  }

  async function purgeFile(actor: Actor, file: DriveFile): Promise<void> {
    const shas = new Set([
      file.sha256,
      ...(await store.listRevisions(file.id)).map((r) => r.sha256),
    ])
    await access.dropResource(
      ownerIdOf(actor),
      'file',
      file.id,
      (await chainFrom(file.folderId)).map((f) => f.id),
    )
    await store.deleteFile(file.id)
    for (const sha of shas) await dropBlobIfUnused(sha)
  }

  async function purgeFolder(actor: Actor, folder: DriveFolder): Promise<void> {
    const kids = await store.children(folder.id)
    for (const f of kids.files) await purgeFile(actor, f)
    for (const f of kids.folders) await purgeFolder(actor, f)
    await access.dropResource(
      ownerIdOf(actor),
      'folder',
      folder.id,
      (await chainFrom(folder.parentId)).map((f) => f.id),
    )
    await store.deleteFolder(folder.id)
  }

  /** What the actor can view of these items, with their rights; archived ones only with `archived: 'include'`. */
  async function visible(
    actor: Actor,
    items: { folders: DriveFolder[]; files: DriveFile[] },
    opts: { archived: 'hide' | 'include' },
  ) {
    const shown = (f: DriveFolder | DriveFile) =>
      !f.trashedAt && (opts.archived === 'include' || !f.archivedAt)
    const candidates: Entry[] = [
      ...items.folders.filter(shown).map((item) => ({ type: 'folder' as const, item })),
      ...items.files.filter(shown).map((item) => ({ type: 'file' as const, item })),
    ]
    const map = await folderMapFor(candidates.map((e) => parentOf(e.item)))
    const live = candidates.filter((e) => !chainIn(map, parentOf(e.item)).some((f) => f.trashedAt !== null))
    const rights = await rightsEach(actor, live, map)
    const out: ItemView[] = []
    live.forEach((e, i) => {
      const r = rights[i]!
      if (!r.can('view')) return
      const v = e.type === 'folder' ? folderView(e.item as DriveFolder) : fileView(e.item as DriveFile)
      out.push({ ...v, canEdit: r.can('edit'), canManage: r.can('manage') })
    })
    return out
  }

  /** The nearest folder from parentId up that is archived and that the actor can open, if any. */
  async function archivedAbove(actor: Actor, parentId: string | null): Promise<Crumb | null> {
    return (await archivedAboveEach(actor, [parentId]))[0]!
  }

  async function setArchived(
    actor: Actor,
    type: ItemType,
    id: string,
    archived: boolean,
  ): Promise<DriveFolder | DriveFile> {
    const item = await requireItem(actor, type, id, 'edit')
    if (archived && item.archivedAt)
      throw new DriveError('invalid', `“${item.name}” is already archived.`)
    if (!archived && !item.archivedAt)
      throw new DriveError('invalid', `“${item.name}” is not archived.`)
    const patch = archived
      ? { archivedAt: now(), archivedBy: ownerIdOf(actor) }
      : { archivedAt: null, archivedBy: null }
    if (type === 'folder') await store.updateFolder(id, patch)
    else await store.updateFile(id, patch)
    return item
  }

  /** Runs an act per item: a DriveError becomes that item's sentence; anything else is a real failure. */
  async function eachItem<T>(
    items: readonly ItemRef[],
    act: (ref: ItemRef) => Promise<T>,
  ): Promise<{ done: T[]; errors: BatchError[] }> {
    const done: T[] = []
    const errors: BatchError[] = []
    for (const ref of items) {
      try {
        done.push(await act(ref))
      } catch (err) {
        if (!(err instanceof DriveError)) throw err
        errors.push({ type: ref.type, id: ref.id, error: err.message })
      }
    }
    return { done, errors }
  }

  /**
   * The items ordered by how deep each sits (stable within a depth): inside
   * out ('deepest') or outside in ('shallowest'). An item that isn't there
   * keeps its place at depth 0; its own act then says why.
   */
  async function byDepth(
    items: readonly ItemRef[],
    order: 'deepest' | 'shallowest',
  ): Promise<ItemRef[]> {
    const depths = new Map<ItemRef, number>()
    for (const r of items) {
      const item = await load(r.type, r.id)
      depths.set(r, item ? (await chainFrom(parentOf(item))).length : 0)
    }
    const sign = order === 'deepest' ? -1 : 1
    return [...items].sort((a, b) => sign * (depths.get(a)! - depths.get(b)!))
  }

  const sorted = <T extends ItemView>(items: T[]): T[] => [
    ...items.filter((i) => i.type === 'folder').sort(byName),
    ...items.filter((i) => i.type === 'file').sort(byName),
  ]

  const service = {
    /** The largest file Drive takes (DRIVE_MAX_FILE_BYTES in the live Drive, 5 GB); bigger files are refused in a sentence. */
    maxUploadBytes: deps.maxUploadBytes,
    /** A folder's contents (null = the actor's own top level), with the path to it and what the actor may do there. */
    async listFolder(actor: Actor, folderId: string | null) {
      if (folderId === null) {
        const kids = await store.children(null)
        const mine = (f: { ownerId: string }) =>
          actor.kind === 'agent' || f.ownerId === actor.userId
        const items = await visible(
          actor,
          { folders: kids.folders.filter(mine), files: kids.files.filter(mine) },
          { archived: 'hide' },
        )
        return {
          folder: null,
          path: [] as Crumb[],
          root: MY_DRIVE,
          items: sorted(items),
          canEdit: true,
          canManage: false,
          archivedIn: null as Crumb | null,
        }
      }
      const folder = await requireFolder(actor, folderId, 'view')
      const { root, path } = await pathFor(actor, (await chainFrom(folder.id)).reverse(), folder)
      const [rights] = await rightsEach(actor, [{ type: 'folder', item: folder }])
      return {
        folder: folderView(folder),
        path,
        root,
        items: sorted(await visible(actor, await store.children(folder.id), { archived: 'hide' })),
        canEdit: rights!.can('edit'),
        canManage: rights!.can('manage'),
        /** The archived folder above this one, when it sits inside one (the folder itself: `folder.archivedAt`). */
        archivedIn: await archivedAbove(actor, folder.parentId),
      }
    },

    /** Items other people shared with the actor: the top-most ones they can view (a shared folder, not each file in it). */
    async sharedWithMe(actor: Actor): Promise<ItemView[]> {
      if (actor.kind !== 'user') return []
      // Top-most is decided over everything viewable, archived included: the
      // contents of an archived shared folder don't surface on their own.
      // Source folders have their own rail section, so they are not listed here.
      // A top-most item holds a grant itself (its parent would otherwise inherit
      // the view it has), so only what grants name is read; the owner and admins
      // view everything, so for them it is the top level.
      const granted = await access.grantedItems(actor.userId)
      const ids = (type: ItemType) => granted.items.filter((i) => i.resourceType === type).map((i) => i.resourceId)
      const found = granted.everything
        ? await store.children(null)
        : { folders: await store.getFolders(ids('folder')), files: await store.getFiles(ids('file')) }
      const people = {
        folders: found.folders.filter((f) => f.source === null),
        files: found.files.filter((f) => f.source === null),
      }
      const all = await visible(actor, people, { archived: 'include' })
      const parentIds = [...new Set(all.flatMap((i) => (i.parentId ? [i.parentId] : [])))]
      const parents = (await store.getFolders(parentIds)).filter((f) => f.source === null)
      const viewable = new Set(
        (await visible(actor, { folders: parents, files: [] }, { archived: 'include' })).map((i) => i.id),
      )
      return sorted(
        all.filter(
          (i) =>
            !i.archivedAt &&
            i.ownerId !== actor.userId &&
            !(i.parentId && viewable.has(i.parentId)),
        ),
      )
    },

    /** The source roots the actor can open, for the Drive rail (one section each), by name. */
    async sourceRoots(actor: Actor): Promise<SourceRootView[]> {
      const roots = (await store.sourceRoots()).filter((r) => !r.trashedAt && r.source !== null)
      const rights = await rightsEach(actor, roots.map((item) => ({ type: 'folder' as const, item })))
      return roots
        .filter((_, i) => rights[i]!.can('view'))
        .map((r) => ({ source: r.source!, folderId: r.id, name: r.name, href: sourcePathRoot(r).href }))
        .sort((a, b) => a.name.localeCompare(b.name))
    },

    /** Messages: the conversation attachment folders (inside the Messages folder) the actor can open. */
    async messagesFolders(actor: Actor): Promise<ItemView[]> {
      const top = await store.children(null)
      const roots = top.folders.filter((r) => r.ownerId === MESSAGES_SYSTEM_OWNER && !r.trashedAt)
      if (roots.length === 0) return []
      const rank = new Map(roots.map((r, i) => [r.id, i]))
      const kids = (await store.childrenOfFolders(roots.map((r) => r.id))).folders.sort(
        (a, b) => rank.get(a.parentId!)! - rank.get(b.parentId!)!,
      )
      return sorted(await visible(actor, { folders: kids, files: [] }, { archived: 'hide' }))
    },

    /**
     * Unified Drive overview: every top-level accessible item across My drive,
     * Shared with me, Messages and read-only sources, tagged with its origin,
     * deduplicated by `type:id` (preferring `'mine'`), newest first (folders and files mixed, ties by
     * name): what was just added stays on top instead of falling behind every shared folder.
     */
    async listOverview(actor: Actor): Promise<OverviewItemView[]> {
      const [mine, shared, messages, roots] = await Promise.all([
        service.listFolder(actor, null),
        service.sharedWithMe(actor),
        service.messagesFolders(actor),
        service.sourceRoots(actor),
      ])
      const sourceRootIds = new Set(roots.map((r) => r.folderId))
      const byKey = new Map<string, OverviewItemView>()
      const add = (item: ItemView, origin: DriveOrigin, originLabel: string) => {
        const key = `${item.type}:${item.id}`
        if (!byKey.has(key)) byKey.set(key, { ...item, origin, originLabel })
      }
      for (const item of mine.items) {
        // For the agent, listFolder(agent, null) returns every top-level folder, including
        // source roots and the synthetic Messages container; let those land in their own origins.
        if (
          item.type === 'folder' &&
          (sourceRootIds.has(item.id) || item.ownerId === MESSAGES_SYSTEM_OWNER)
        )
          continue
        add(item, 'mine', MY_DRIVE.label)
      }
      for (const item of messages) add(item, 'messages', MESSAGES.label)
      const rootFolders = new Map((await store.getFolders(roots.map((r) => r.folderId))).map((f) => [f.id, f]))
      const shownRoots = roots.flatMap((r) => {
        const folder = rootFolders.get(r.folderId)
        return folder && !folder.trashedAt && !folder.archivedAt ? [{ r, folder }] : []
      })
      const rootRights = await rightsEach(actor, shownRoots.map(({ folder }) => ({ type: 'folder' as const, item: folder })))
      shownRoots.forEach(({ r, folder }, i) =>
        add(
          { ...folderView(folder), canEdit: rootRights[i]!.can('edit'), canManage: rootRights[i]!.can('manage') },
          'source',
          r.name,
        ),
      )
      for (const item of shared) {
        // The synthetic Messages container is surfaced via its conversation folders above, not as a shared item.
        if (
          item.type === 'folder' &&
          item.ownerId === MESSAGES_SYSTEM_OWNER &&
          item.parentId === null
        )
          continue
        add(item, 'shared', SHARED.label)
      }
      return [...byKey.values()].sort(
        (a, b) => b.updatedAt.getTime() - a.updatedAt.getTime() || byName(a, b),
      )
    },

    /**
     * What a listing shows beyond the item (keyed `type:id`): the owner's name
     * (null when the owner is no member — the agent, a removed person) and
     * whether it is shared with anyone besides its owner — told only to those
     * who manage the item (they could open its Share dialog anyway), else null.
     */
    async describeItems(
      actor: Actor,
      items: readonly ItemView[],
    ): Promise<Record<string, ItemDescription>> {
      const people = new Map(
        (await access.shareTargets()).people.map((p) => [p.id, p.name || p.email]),
      )
      const ids = (type: ItemType) => [...new Set(items.filter((i) => i.type === type).map((i) => i.id))]
      const [folders, files] = await Promise.all([store.getFolders(ids('folder')), store.getFiles(ids('file'))])
      const loaded = new Map<string, Entry>([
        ...folders.map((item): [string, Entry] => [`folder:${item.id}`, { type: 'folder', item }]),
        ...files.map((item): [string, Entry] => [`file:${item.id}`, { type: 'file', item }]),
      ])
      const present = [...loaded.values()]
      const rights = await rightsEach(actor, present)
      const facts = new Map(
        present.map((e, i) => [
          `${e.type}:${e.item.id}`,
          { source: sourceRootOf(e.item, rights[i]!.chain), manages: rights[i]!.can('manage') },
        ]),
      )
      const managed = present.filter((e) => facts.get(`${e.type}:${e.item.id}`)!.manages)
      const grants = new Map<string, Grant[]>()
      if (managed.length > 0)
        for (const g of await access.listGrantsOn(managed.map((e) => ({ resourceType: e.type, resourceId: e.item.id })))) {
          const key = `${g.resourceType}:${g.resourceId}`
          grants.set(key, [...(grants.get(key) ?? []), g])
        }
      const out: Record<string, ItemDescription> = {}
      for (const item of items) {
        const key = `${item.type}:${item.id}`
        const fact = facts.get(key)
        const source = fact?.source ?? null
        const ownerName = source
          ? source.name
          : item.ownerId === MESSAGES_SYSTEM_OWNER
            ? 'Messages'
            : (people.get(item.ownerId) ?? null)
        // A source root's company-wide view grant is how it is made, not sharing someone chose.
        const shared = fact?.manages
          ? (grants.get(key) ?? []).some(
              (g) =>
                !(g.subject.kind === 'user' && g.subject.userId === item.ownerId) &&
                !(source?.id === item.id && g.subject.kind === 'company' && g.level === 'view'),
            )
          : null
        out[key] = {
          ownerName,
          shared,
          readOnlyFrom: source ? source.name : null,
        }
      }
      return out
    },

    async search(actor: Actor, query: string): Promise<ItemView[]> {
      const q = query.trim()
      if (!q) return []
      // Archived items are still found, marked (inside an archived folder counts).
      const found = await visible(actor, await store.findByName(q), { archived: 'include' })
      const above = await archivedAboveEach(actor, found.map((i) => i.parentId))
      return sorted(found.map((i, n) => ({ ...i, inArchive: i.archivedAt !== null || above[n] !== null })))
    },

    /** Trashed items the actor can change (only the item that was trashed, not what's inside it). */
    async trash(actor: Actor): Promise<ItemView[]> {
      const all = await store.findByName('')
      const trashed: Entry[] = [
        ...all.folders.filter((f) => f.trashedAt).map((item) => ({ type: 'folder' as const, item })),
        ...all.files.filter((f) => f.trashedAt).map((item) => ({ type: 'file' as const, item })),
      ]
      const rights = await rightsEach(actor, trashed)
      const out: ItemView[] = []
      trashed.forEach((e, i) => {
        if (!rights[i]!.can('edit')) return
        const v = e.type === 'folder' ? folderView(e.item as DriveFolder) : fileView(e.item as DriveFile)
        out.push({ ...v, canEdit: true, canManage: rights[i]!.can('manage') })
      })
      return out.sort((a, b) => (b.trashedAt?.getTime() ?? 0) - (a.trashedAt?.getTime() ?? 0))
    },

    async createFolder(actor: Actor, parentId: string | null, rawName: string): Promise<ItemView> {
      const name = cleanName(rawName)
      await requireTarget(actor, parentId)
      const at = now()
      const folder: DriveFolder = {
        id: randomUUID(),
        parentId,
        name,
        ownerId: ownerIdOf(actor),
        createdAt: at,
        updatedAt: at,
        trashedAt: null,
        archivedAt: null,
        archivedBy: null,
        source: null,
      }
      await store.insertFolder(folder)
      await grantCreator(actor, 'folder', folder.id)
      return folderView(folder)
    },

    /**
     * Adds a file to a folder (null: the actor's My drive). When a file of
     * that exact name is already there (not trashed; archived ones count, they
     * are still in the folder) `onConflict` decides; see OnConflict. Names
     * compare exactly, as Drive paths do (readAtPath, app snapshots).
     */
    async upload(
      actor: Actor,
      folderId: string | null,
      file: UploadFile,
      onConflict: OnConflict,
    ): Promise<ItemView & { outcome: UploadOutcome }> {
      if ('bytes' in file) return uploadContent(actor, folderId, file.name, file.bytes, file.mime, onConflict)
      try {
        return await uploadContent(actor, folderId, file.name, file.staged, file.mime, onConflict)
      } finally {
        // Refused (clash, size, access): the staged bytes go; stored: nothing is left to discard.
        await file.staged.discard()
      }
    },

    /** Streams bytes to disk for a later upload (the HTTP upload route); see UploadFile. No database call. */
    stageUpload(source: AsyncIterable<Uint8Array>): Promise<StagedBlob> {
      return blobs.stage(source)
    },

    /**
     * New → Document (.md) / Table (.csv): an empty file (its first save is its
     * first revision), or — with `content` (the agent's drive.create_document) —
     * a file with that text as its first revision. New → Spreadsheet (.xlsx):
     * an empty Excel workbook with one sheet (its bytes are the first
     * revision); it starts empty, its cells are written with drive.sheet_write.
     */
    async createDocument(
      actor: Actor,
      folderId: string | null,
      kind: DocumentKind,
      rawName?: string,
      content?: string,
    ): Promise<ItemView> {
      const base = rawName?.trim() || UNTITLED[kind]
      const name = base.toLowerCase().endsWith(`.${kind}`) ? base : `${base}.${kind}`
      if (kind === 'xlsx') {
        if (content !== undefined)
          throw new DriveError(
            'invalid',
            'A new spreadsheet starts empty; write its cells with drive.sheet_write after creating it.',
          )
        const { newWorkbookBytes } = await import('./office/xlsx/new-workbook')
        return fileView(await addFile(actor, folderId, name, newWorkbookBytes(), OFFICE_MIME.xlsx))
      }
      const bytes = new TextEncoder().encode(content ?? '')
      return fileView(
        await addFile(actor, folderId, name, bytes, kind === 'md' ? 'text/markdown' : 'text/csv'),
      )
    },

    /**
     * Make an editable .xlsx copy of a spreadsheet shown read-only (.xls,
     * .ods): converted (src/lib/office/xlsx/convert.ts) and saved as a new
     * file next to the original — or in `folderId` — a taken name getting
     * “ (2)”. The original is left as it is; `notKept` names what the copy
     * does not carry over.
     */
    async makeXlsxCopy(
      actor: Actor,
      id: string,
      folderId?: string | null,
    ): Promise<{ file: ItemView; source: ItemView; notKept: readonly ConversionLoss[] }> {
      const file = await requireFile(actor, id, 'view')
      const kind = officeKind(file.name, file.mime)
      if (kind !== 'xls' && kind !== 'ods')
        throw new DriveError(
          'invalid',
          kind === 'xlsx'
            ? `“${file.name}” is already an Excel workbook; edit it directly.`
            : `“${file.name}” is not an Excel 97–2003 (.xls) or OpenDocument (.ods) spreadsheet.`,
        )
      const [{ convertToXlsx, xlsxCopyName }, { XlsxError }] = await Promise.all([
        import('eigen-sdk/official/office/xlsx/convert'),
        import('eigen-sdk/official/office/xlsx/workbook'),
      ])
      let conversion: Awaited<ReturnType<typeof convertToXlsx>>
      try {
        conversion = await convertToXlsx(kind, await blobs.get(file.sha256))
      } catch (err) {
        if (err instanceof XlsxError)
          throw new DriveError('invalid', `“${file.name}” could not be converted: ${err.message}`, undefined, {
            cause: err,
          })
        throw err
      }
      const { outcome: _outcome, ...copy } = await service.upload(
        actor,
        folderId === undefined ? file.folderId : folderId,
        { name: xlsxCopyName(file.name), bytes: conversion.bytes, mime: OFFICE_MIME.xlsx },
        'keep_both',
      )
      return { file: copy, source: fileView(file), notKept: conversion.notKept }
    },

    async rename(actor: Actor, type: ItemType, id: string, rawName: string): Promise<ItemView> {
      const name = cleanName(rawName)
      await requireItem(actor, type, id, 'edit')
      if (type === 'folder') await store.updateFolder(id, { name, updatedAt: now() })
      else await store.updateFile(id, { name, updatedAt: now() })
      return view(type, id)
    },

    async move(
      actor: Actor,
      type: ItemType,
      id: string,
      targetFolderId: string | null,
    ): Promise<ItemView> {
      await requireItem(actor, type, id, 'edit')
      await requireTarget(actor, targetFolderId)
      if (type === 'folder' && targetFolderId !== null) {
        const chain = [targetFolderId, ...(await chainFrom(targetFolderId)).map((f) => f.id)]
        if (chain.includes(id)) throw new DriveError('invalid', 'A folder can’t move into itself.')
      }
      if (type === 'folder')
        await store.updateFolder(id, { parentId: targetFolderId, updatedAt: now() })
      else await store.updateFile(id, { folderId: targetFolderId, updatedAt: now() })
      return view(type, id)
    },

    async moveToTrash(actor: Actor, type: ItemType, id: string): Promise<void> {
      await requireItem(actor, type, id, 'edit')
      if (type === 'folder') await store.updateFolder(id, { trashedAt: now() })
      else await store.updateFile(id, { trashedAt: now() })
    },

    /** Back from the trash; to the top level when the folder it was in is itself in the trash. */
    async restore(actor: Actor, type: ItemType, id: string): Promise<ItemView> {
      const item = await requireItem(actor, type, id, 'edit', { trashed: true })
      if (!item.trashedAt) throw new DriveError('invalid', `That ${type} is not in the trash.`)
      const orphan = await inTrash(parentOf(item))
      if (type === 'folder')
        await store.updateFolder(id, { trashedAt: null, ...(orphan ? { parentId: null } : {}) })
      else await store.updateFile(id, { trashedAt: null, ...(orphan ? { folderId: null } : {}) })
      return view(type, id)
    },

    /** Deletes a trashed item and everything in it, for good. Needs manage (the owner and admins always have it). */
    async deleteForever(actor: Actor, type: ItemType, id: string): Promise<void> {
      const item = await requireItem(actor, type, id, 'manage', { trashed: true })
      if (!item.trashedAt) throw new DriveError('invalid', 'Move it to the trash first.')
      if (type === 'folder') await purgeFolder(actor, item as DriveFolder)
      else await purgeFile(actor, item as DriveFile)
    },

    /**
     * Where a folder's or file's path starts for `actor` (its PathRoot): the Drive area's rail
     * marks the section from it (the layout stays in the core; it asks through port drive.files).
     */
    async pathRoot(actor: Actor, type: ItemType, id: string): Promise<PathRoot> {
      const item = type === 'folder' ? await requireFolder(actor, id, 'view') : await requireFile(actor, id, 'view')
      const parentId = type === 'folder' ? item.id : (item as DriveFile).folderId
      const chain = parentId ? (await chainFrom(parentId)).reverse() : []
      return (await pathFor(actor, chain, item)).root
    },

    async fileInfo(actor: Actor, id: string) {
      const file = await requireFile(actor, id, 'view')
      const { root, path } = await pathFor(
        actor,
        file.folderId ? (await chainFrom(file.folderId)).reverse() : [],
        file,
      )
      return {
        file: fileView(file),
        path,
        root,
        canEdit: await allows(actor, 'file', file, 'edit'),
        canManage: await allows(actor, 'file', file, 'manage'),
        /** The archived folder this file sits in, if any (the file itself: `file.archivedAt`). */
        archivedIn: await archivedAbove(actor, file.folderId),
      }
    },

    async readFile(actor: Actor, id: string): Promise<{ file: DriveFile; bytes: Uint8Array }> {
      const file = await requireFile(actor, id, 'view')
      return { file, bytes: await blobs.get(file.sha256) }
    },

    /**
     * A file's bytes as a stream (unsealed chunk by chunk) for large reads
     * such as video ranges: memory stays flat whatever the file's size.
     * Same access as readFile (view).
     */
    async streamFile(actor: Actor, id: string): Promise<{ file: DriveFile; stream: AsyncIterable<Uint8Array> }> {
      const file = await requireFile(actor, id, 'view')
      return { file, stream: blobs.stream(file.sha256) }
    },

    /**
     * A file by its path below a folder (names, one per level), for a
     * rendered HTML page's own styles, scripts and images. No `.`/`..`, so a
     * path never leaves the folder; two items with the asked-for name fail
     * loud instead of picking one. Needs view access, like opening the file.
     */
    async readAtPath(
      actor: Actor,
      folderId: string,
      segments: readonly string[],
    ): Promise<{ file: DriveFile; bytes: Uint8Array }> {
      if (segments.length === 0) throw new DriveError('not_found', 'No such file.')
      const bad = segments.find((s) => s === '' || s === '.' || s === '..')
      if (bad !== undefined)
        throw new DriveError('invalid', `“${bad}” is not allowed in a Drive path.`)
      let folder = await requireFolder(actor, folderId, 'view')
      for (const [i, name] of segments.entries()) {
        const kids = await store.children(folder.id)
        const last = i === segments.length - 1
        const hits = (last ? kids.files : kids.folders).filter(
          (k) => k.name === name && !k.trashedAt,
        )
        if (hits.length === 0)
          throw new DriveError('not_found', `No “${segments.slice(0, i + 1).join('/')}” here.`)
        if (hits.length > 1)
          throw new DriveError(
            'invalid',
            `There are ${hits.length} items named "${name}" here; rename one so the path is clear.`,
          )
        if (last) {
          const file = await requireFile(actor, hits[0]!.id, 'view')
          return { file, bytes: await blobs.get(file.sha256) }
        }
        folder = await requireFolder(actor, hits[0]!.id, 'view')
      }
      throw new Error('unreachable: the loop returns on the last segment')
    },

    /**
     * Whether a folder is a web app (web-app.ts): its own top-level
     * package.json, not trashed. Two of them fail loud, like readAtPath.
     * Needs view access on the folder.
     */
    async webApp(
      actor: Actor,
      folderId: string,
    ): Promise<{ folder: ItemView; webApp: WebApp | null }> {
      const folder = await requireFolder(actor, folderId, 'view')
      const files = (await store.children(folder.id)).files.filter((f) => !f.trashedAt)
      const pkgs = files.filter((f) => f.name === 'package.json')
      if (pkgs.length > 1)
        throw new DriveError(
          'invalid',
          `There are ${pkgs.length} items named "package.json" in “${folder.name}”; rename one so it is clear which one runs.`,
        )
      if (pkgs.length === 0) return { folder: folderView(folder), webApp: null }
      const text = new TextDecoder().decode(await blobs.get(pkgs[0]!.sha256))
      return {
        folder: folderView(folder),
        webApp: webAppOf(
          text,
          files.map((f) => f.name),
        ),
      }
    },

    /** A folder the actor can view (not trashed), as a listing shows it. */
    async folderInfo(actor: Actor, folderId: string): Promise<ItemView> {
      return folderView(await requireFolder(actor, folderId, 'view'))
    },

    /**
     * Every file below a folder as it is now, for an app preview's snapshot:
     * paths relative to the folder, trashed items and node_modules/.git
     * directories (at any depth) left out, archived ones kept (archive is a
     * view state, the files are still the folder's). Fails loud over the
     * contract's limits and when two items share a name at one path (a tar
     * can't hold both). Needs view access on the folder; a grant covers
     * everything below it, so the files inside need no check of their own.
     * `read` returns a file's bytes.
     */
    async snapshotFiles(
      actor: Actor,
      folderId: string,
    ): Promise<{ folder: ItemView; files: SnapshotFile[]; bytes: number }> {
      const root = await requireFolder(actor, folderId, 'view')
      const files: SnapshotFile[] = []
      let bytes = 0
      const walk = async (folder: DriveFolder, prefix: string): Promise<void> => {
        const kids = await store.children(folder.id)
        const folders = kids.folders
          .filter((f) => !f.trashedAt && !SNAPSHOT_SKIP_DIRS.has(f.name))
          .sort((a, b) => a.name.localeCompare(b.name))
        const live = kids.files
          .filter((f) => !f.trashedAt)
          .sort((a, b) => a.name.localeCompare(b.name))
        const count = new Map<string, number>()
        for (const n of [...folders.map((f) => f.name), ...live.map((f) => f.name)])
          count.set(n, (count.get(n) ?? 0) + 1)
        for (const [name, n] of count) {
          if (n > 1)
            throw new DriveError(
              'invalid',
              `There are ${n} items named "${name}" in “${prefix ? `${root.name}/${prefix.slice(0, -1)}` : root.name}”; rename one so the app's files are clear.`,
            )
        }
        for (const f of live) {
          bytes += f.size
          files.push({
            path: `${prefix}${f.name}`,
            size: f.size,
            sha256: f.sha256,
            mtime: f.updatedAt,
            read: () => blobs.get(f.sha256),
          })
          if (files.length > SNAPSHOT_MAX_FILES)
            throw new DriveError(
              'too_large',
              `“${root.name}” has more than ${SNAPSHOT_MAX_FILES.toLocaleString('en')} files (node_modules and .git left out); an app can run with at most that many.`,
            )
          if (bytes > SNAPSHOT_MAX_BYTES)
            throw new DriveError(
              'too_large',
              `“${root.name}” holds more than ${formatBytes(SNAPSHOT_MAX_BYTES)} (node_modules and .git left out); an app can run with at most that much.`,
            )
        }
        for (const f of folders) await walk(f, `${prefix}${f.name}/`)
      }
      await walk(root, '')
      return { folder: folderView(root), files, bytes }
    },

    /** `maxBytes` caps the text returned (a text file by its size, before reading; an office file by its extracted text). */
    async readText(
      actor: Actor,
      id: string,
      opts: { maxBytes?: number } = {},
    ): Promise<{ file: ItemView; content: string }> {
      const file = await requireFile(actor, id, 'view')
      const tooLarge = () =>
        new DriveError(
          'too_large',
          `“${file.name}” is too large to read as text (more than ${formatBytes(opts.maxBytes!)}); download it instead.`,
        )
      const office = officeKind(file.name, file.mime)
      if (office) {
        const bytes = await blobs.get(file.sha256)
        let content: string
        try {
          content = await extractOfficeText(office, bytes)
        } catch (err) {
          if (err instanceof OfficeNotSupportedError)
            throw new DriveError('invalid', err.message, undefined, { cause: err })
          const why = err instanceof Error ? err.message : String(err)
          throw new DriveError('invalid', `“${file.name}” could not be read: ${why}`, undefined, {
            cause: err,
          })
        }
        if (
          opts.maxBytes !== undefined &&
          new TextEncoder().encode(content).byteLength > opts.maxBytes
        )
          throw tooLarge()
        return { file: fileView(file), content }
      }
      if (!isTextFile(file.name, file.mime))
        throw new DriveError('invalid', `“${file.name}” is not a text file; look at an image or a PDF with drive.view_image.`)
      if (opts.maxBytes !== undefined && file.size > opts.maxBytes) throw tooLarge()
      return {
        file: fileView(file),
        content: new TextDecoder().decode(await blobs.get(file.sha256)),
      }
    },

    /** Saves new text into a Markdown/CSV file (one revision per editing session, see saveContent). */
    async writeText(
      actor: Actor,
      id: string,
      content: string,
      sessionId?: string,
    ): Promise<{ file: ItemView; revision: DriveRevision }> {
      const file = await requireFile(actor, id, 'edit')
      if (!isTextDocument(file.name))
        throw new DriveError(
          'invalid',
          `Only Markdown (.md) and table (.csv) files are written as text; “${file.name}” is not one.`,
        )
      return saveContent(actor, file, new TextEncoder().encode(content), sessionId)
    },

    /**
     * Saves new HTML into an HTML page (an artifact, ./artifact.ts): a new
     * revision. `baseSha256`: the content the writer started from (a targeted
     * edit read it first); when the file has changed since, nothing is saved
     * (`conflict`) — never a silent overwrite.
     */
    async writeHtml(
      actor: Actor,
      id: string,
      content: string,
      opts: { baseSha256?: string } = {},
    ): Promise<{ file: ItemView; revision: DriveRevision }> {
      const file = await requireFile(actor, id, 'edit')
      if (!isHtmlFile(file.name))
        throw new DriveError('invalid', `Only HTML pages (.html) are written as HTML; “${file.name}” is not one.`)
      if (opts.baseSha256 !== undefined && opts.baseSha256 !== file.sha256)
        throw new DriveError('conflict', `“${file.name}” was changed while this edit was made; read it again and redo the edit.`)
      return saveContent(actor, file, new TextEncoder().encode(content), undefined)
    },

    /**
     * Saves new bytes into a PDF, Word, PowerPoint or Excel file — what its
     * viewer or an office tool produced (one revision per editing session,
     * see saveContent). The bytes must be of the file's own format.
     * `baseSha256`: the content the writer started from; when the file has
     * changed since, nothing is saved (`conflict`) — never a silent overwrite.
     */
    async writeBytes(
      actor: Actor,
      id: string,
      bytes: Uint8Array,
      sessionId?: string,
      opts: { baseSha256?: string } = {},
    ): Promise<{ file: ItemView; revision: DriveRevision }> {
      const file = await requireFile(actor, id, 'edit')
      const kind = officeKind(file.name, file.mime)
      if (!kind)
        throw new DriveError(
          'invalid',
          `Only PDF, Word (.docx), PowerPoint (.pptx) and Excel (.xlsx) files are saved as bytes; “${file.name}” is not one.`,
        )
      if (READ_ONLY_OFFICE_KINDS.includes(kind))
        throw new DriveError(
          'invalid',
          `“${file.name}” is an ${OFFICE_LABEL[kind]}, which is shown read-only and never saved in place; make an editable .xlsx copy (drive.make_xlsx_copy) and edit that.`,
        )
      if (opts.baseSha256 !== undefined && opts.baseSha256 !== file.sha256)
        throw new DriveError(
          'conflict',
          `“${file.name}” was changed since you opened it (saved ${file.updatedAt.toISOString().slice(0, 16).replace('T', ' ')} UTC). Your changes were not saved; reload to see the newer version.`,
        )
      if (!hasOfficeSignature(kind, bytes))
        throw new DriveError(
          'invalid',
          `That content is not a ${OFFICE_LABEL[kind]}, so it was not saved into “${file.name}”.`,
        )
      return saveContent(actor, file, bytes, sessionId)
    },

    async listRevisions(actor: Actor, id: string): Promise<ListedRevision[]> {
      await requireFile(actor, id, 'view')
      return presentRevisions(await store.listRevisions(id))
    },

    /** Restoring a revision saves its text again as the newest revision (history is never rewritten). */
    async restoreRevision(
      actor: Actor,
      id: string,
      revisionId: string,
      sessionId?: string,
    ): Promise<{ file: ItemView; revision: DriveRevision }> {
      const file = await requireFile(actor, id, 'edit')
      const rev = await store.getRevision(revisionId)
      if (!rev || rev.fileId !== file.id) throw new DriveError('not_found', 'No such revision.')
      await requireWriteTurn(actor, id, sessionId)
      const at = now()
      await store.updateFile(id, { sha256: rev.sha256, size: rev.size, updatedAt: at })
      const revision = await storeRevision(id, rev.sha256, rev.size, actor, at)
      return { file: await view('file', id), revision }
    },

    /** The text of one revision (viewing an older version). */
    async readRevision(
      actor: Actor,
      id: string,
      revisionId: string,
    ): Promise<{ revision: DriveRevision; content: string }> {
      const file = await requireFile(actor, id, 'view')
      const rev = await store.getRevision(revisionId)
      if (!rev || rev.fileId !== file.id) throw new DriveError('not_found', 'No such revision.')
      return { revision: rev, content: new TextDecoder().decode(await blobs.get(rev.sha256)) }
    },

    /** Whether the file keeps a revision per editing session (on unless switched off). */
    async keepsRevisions(actor: Actor, id: string): Promise<boolean> {
      await requireFile(actor, id, 'view')
      return !(await store.revisionsOff(id))
    },

    /**
     * Switches keeping revisions on or off for one file (Contribute d046cd3f). Off: saves
     * replace the newest revision instead of adding one; the history from before stays.
     */
    async setKeepRevisions(actor: Actor, id: string, keep: boolean): Promise<{ file: ItemView; keepRevisions: boolean }> {
      const file = await requireEditable(actor, id)
      await store.setRevisionsOff(file.id, keep ? null : { by: ownerIdOf(actor), at: now() })
      return { file: await view('file', file.id), keepRevisions: keep }
    },

    /**
     * What changed in a text file from one revision to another, or (to = null) to its current
     * text: a line diff (revision-diff.ts), structure only.
     */
    async diffRevisions(
      actor: Actor,
      id: string,
      fromRevisionId: string,
      toRevisionId: string | null,
    ): Promise<{ file: ItemView; from: DriveRevision; to: DriveRevision | null } & TextDiff> {
      const file = await requireFile(actor, id, 'view')
      if (!isTextFile(file.name, file.mime))
        throw new DriveError('invalid', `“${file.name}” is not a text file, so its versions can’t be compared line by line.`)
      const revisionOf = async (revisionId: string) => {
        const rev = await store.getRevision(revisionId)
        if (!rev || rev.fileId !== file.id) throw new DriveError('not_found', 'No such revision.')
        return rev
      }
      const decode = async (sha: string) => new TextDecoder().decode(await blobs.get(sha))
      const from = await revisionOf(fromRevisionId)
      const to = toRevisionId === null ? null : await revisionOf(toRevisionId)
      try {
        const diff = diffText(await decode(from.sha256), await decode(to ? to.sha256 : file.sha256))
        return { file: await view('file', file.id), from, to, ...diff }
      } catch (err) {
        if (err instanceof DiffTooLargeError) throw new DriveError('too_large', err.message)
        throw err
      }
    },

    /** The bytes of one revision (an earlier version of an office file, to download). */
    async readRevisionBytes(
      actor: Actor,
      id: string,
      revisionId: string,
    ): Promise<{ file: DriveFile; revision: DriveRevision; bytes: Uint8Array }> {
      const file = await requireFile(actor, id, 'view')
      const rev = await store.getRevision(revisionId)
      if (!rev || rev.fileId !== file.id) throw new DriveError('not_found', 'No such revision.')
      return { file, revision: rev, bytes: await blobs.get(rev.sha256) }
    },

    /** Who is editing (view access is enough to ask). */
    async lockStatus(actor: Actor, id: string): Promise<LockView> {
      await requireFile(actor, id, 'view')
      const cur = await locks.get(id)
      return isLive(cur, now(), lockTtl)
        ? { state: 'locked', holder: await namedHolder(cur) }
        : { state: 'free' }
    },

    /** Opens a file for editing: takes the lock unless another live session holds it (`takeover` takes it anyway). */
    async acquireLock(
      actor: Actor,
      id: string,
      sessionId: string,
      opts: { takeover?: boolean } = {},
    ): Promise<LockView> {
      await requireEditable(actor, id)
      const at = now()
      const got = await locks.claim(
        { fileId: id, userId: ownerIdOf(actor), sessionId, acquiredAt: at, heartbeatAt: at },
        { staleBefore: new Date(at.getTime() - lockTtl), force: !!opts.takeover },
      )
      return got.sessionId === sessionId
        ? { state: 'held', since: got.acquiredAt }
        : { state: 'locked', holder: await namedHolder(got) }
    },

    /** Keeps a held lock alive; `locked` means someone took over (or it went stale and was taken). */
    async heartbeatLock(actor: Actor, id: string, sessionId: string): Promise<LockView> {
      await requireEditable(actor, id)
      const at = now()
      if (await locks.touch(id, sessionId, at)) {
        const cur = await locks.get(id)
        return { state: 'held', since: cur?.acquiredAt ?? at }
      }
      const cur = await locks.get(id)
      return cur ? { state: 'locked', holder: await namedHolder(cur) } : { state: 'free' }
    },

    async releaseLock(actor: Actor, id: string, sessionId: string): Promise<void> {
      await requireFile(actor, id, 'view')
      await locks.release(id, sessionId)
    },

    /** Archives an item the actor can edit: it leaves the normal views and stays where it is. */
    async archive(actor: Actor, type: ItemType, id: string): Promise<ItemView> {
      await setArchived(actor, type, id, true)
      return view(type, id)
    },

    /** Back in the normal views; `stillIn` names an archived folder it is still inside. */
    async unarchive(
      actor: Actor,
      type: ItemType,
      id: string,
    ): Promise<{ item: ItemView; stillIn: Crumb | null }> {
      const item = await setArchived(actor, type, id, false)
      return { item: await view(type, id), stillIn: await archivedAbove(actor, parentOf(item)) }
    },

    /** Archives each item it can (one confirmation in the UI, one approval for the agent) and says why for the rest. */
    async archiveMany(
      actor: Actor,
      items: readonly ItemRef[],
    ): Promise<{ archived: ItemView[]; errors: BatchError[] }> {
      const { done, errors } = await eachItem(items, async (r) => {
        await setArchived(actor, r.type, r.id, true)
        return view(r.type, r.id)
      })
      return { archived: done, errors }
    },

    async unarchiveMany(
      actor: Actor,
      items: readonly ItemRef[],
    ): Promise<{
      unarchived: Array<{ item: ItemView; stillIn: Crumb | null }>
      errors: BatchError[]
    }> {
      const { done, errors } = await eachItem(items, async (r) => {
        const item = await setArchived(actor, r.type, r.id, false)
        return {
          item: await view(r.type, r.id),
          stillIn: await archivedAbove(actor, parentOf(item)),
        }
      })
      return { unarchived: done, errors }
    },

    /*
     * The selection bar's acts (several items at once): each item goes
     * through the single act — the same access checks, the same sentences —
     * and the answer is per item. Order is by depth where it matters, so a
     * folder and something inside it selected together never fail each
     * other: trash and delete forever go inside out, restore outside in.
     */

    async moveMany(
      actor: Actor,
      items: readonly ItemRef[],
      targetFolderId: string | null,
    ): Promise<{ moved: ItemView[]; errors: BatchError[] }> {
      const { done, errors } = await eachItem(items, (r) =>
        service.move(actor, r.type, r.id, targetFolderId),
      )
      return { moved: done, errors }
    },

    async trashMany(
      actor: Actor,
      items: readonly ItemRef[],
    ): Promise<{ trashed: ItemView[]; errors: BatchError[] }> {
      const { done, errors } = await eachItem(await byDepth(items, 'deepest'), async (r) => {
        await service.moveToTrash(actor, r.type, r.id)
        return view(r.type, r.id)
      })
      return { trashed: done, errors }
    },

    async restoreMany(
      actor: Actor,
      items: readonly ItemRef[],
    ): Promise<{ restored: ItemView[]; errors: BatchError[] }> {
      const { done, errors } = await eachItem(await byDepth(items, 'shallowest'), (r) =>
        service.restore(actor, r.type, r.id),
      )
      return { restored: done, errors }
    },

    async deleteForeverMany(
      actor: Actor,
      items: readonly ItemRef[],
    ): Promise<{ deleted: Array<ItemRef & { name: string }>; errors: BatchError[] }> {
      const { done, errors } = await eachItem(await byDepth(items, 'deepest'), async (r) => {
        const name = (await load(r.type, r.id))?.name
        await service.deleteForever(actor, r.type, r.id)
        return { type: r.type, id: r.id, name: name ?? '' }
      })
      return { deleted: done, errors }
    },

    /**
     * Shares several items at once: adds the grants to each item the actor
     * may manage. It only ever adds access — a person or group who already
     * has as much or more keeps it, nobody is removed.
     */
    async shareMany(
      actor: Actor,
      items: readonly ItemRef[],
      entries: ReadonlyArray<{ subject: GrantSubject; level: AccessLevel }>,
    ): Promise<{ shared: ItemView[]; errors: BatchError[] }> {
      const seen = new Set<string>()
      for (const e of entries) {
        const key = subjectKey(e.subject)
        if (seen.has(key)) throw new DriveError('invalid', 'Each person or group can be named once.')
        seen.add(key)
      }
      const { done, errors } = await eachItem(items, async (r) => {
        const merged = new Map(
          (await service.getGrants(actor, r.type, r.id)).map((g) => [
            subjectKey(g.subject),
            { subject: g.subject, level: g.level },
          ]),
        )
        for (const e of entries) {
          const have = merged.get(subjectKey(e.subject))
          if (!have || LEVEL_RANK[have.level] < LEVEL_RANK[e.level])
            merged.set(subjectKey(e.subject), { subject: e.subject, level: e.level })
        }
        await service.setGrants(actor, r.type, r.id, [...merged.values()])
        return view(r.type, r.id)
      })
      return { shared: done, errors }
    },

    /**
     * The Archived view: every archived item the actor can open (not in the
     * trash), grouped by the folder it is in — the path as the actor sees it —
     * groups in path order, newest archived first within one.
     */
    async archived(actor: Actor): Promise<ArchiveGroup[]> {
      const people = new Map(
        (await access.shareTargets()).people.map((p) => [p.id, p.name || p.email]),
      )
      const all = await store.listArchived()
      const rows: Array<{ type: ItemType; item: DriveFolder | DriveFile; v: ItemView }> = [
        ...all.folders.map((f) => ({ type: 'folder' as const, item: f, v: folderView(f) })),
        ...all.files.map((f) => ({ type: 'file' as const, item: f, v: fileView(f) })),
      ]
      const groups = new Map<string, { group: ArchiveGroup; label: string }>()
      for (const { type, item, v } of rows) {
        const parentId = parentOf(item)
        if (
          item.trashedAt ||
          (await inTrash(parentId)) ||
          !(await allows(actor, type, item, 'view'))
        )
          continue
        const { root, path } = await pathFor(actor, (await chainFrom(parentId)).reverse(), item)
        const key = `${root.href}|${path.map((c) => c.id).join('/')}`
        let entry = groups.get(key)
        if (!entry) {
          const last = path[path.length - 1]
          entry = {
            group: {
              key,
              folder: last && last.id === parentId ? last : null,
              root,
              path,
              items: [],
            },
            label: [root.label, ...path.map((c) => c.name)].join(' / '),
          }
          groups.set(key, entry)
        }
        entry.group.items.push({
          ...v,
          canEdit: await allows(actor, type, item, 'edit'),
          canManage: await allows(actor, type, item, 'manage'),
          archivedByName: item.archivedBy ? (people.get(item.archivedBy) ?? null) : null,
        })
      }
      const newestFirst = (a: ItemView, b: ItemView) =>
        (b.archivedAt?.getTime() ?? 0) - (a.archivedAt?.getTime() ?? 0)
      return [...groups.values()]
        .sort((a, b) => a.label.localeCompare(b.label))
        .map(({ group }) => ({ ...group, items: group.items.sort(newestFirst) }))
    },

    /**
     * What "sort loose files into folders" puts to Jev, by plain facts only:
     * the actor's loose files (live, not archived, made by people, at the top
     * of their own My drive; newest first, at most `fileLimit`) and their own
     * live folders in My drive (top level first, breadth-first, at most
     * `folderLimit`), each with its path and a few names of what is in it.
     */
    async folderSortCandidates(
      actor: Actor,
      opts: { fileLimit: number; folderLimit: number; sampleNames: number },
    ): Promise<{ files: ItemView[]; moreFiles: boolean; folders: FolderSortTarget[] }> {
      const mine = ownerIdOf(actor)
      const usable = (i: { ownerId: string; trashedAt: Date | null; archivedAt: Date | null; source: string | null }) =>
        i.ownerId === mine && !i.trashedAt && !i.archivedAt && i.source === null
      const top = await store.children(null)
      const loose = top.files.filter(usable).sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
      const folders: FolderSortTarget[] = []
      let level: Array<{ folder: DriveFolder; path: string[] }> = top.folders
        .filter(usable)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((folder) => ({ folder, path: [folder.name] }))
      while (level.length > 0 && folders.length < opts.folderLimit) {
        const next: typeof level = []
        for (const { folder, path } of level) {
          if (folders.length >= opts.folderLimit) break
          const kids = await store.children(folder.id)
          const liveFiles = kids.files.filter((f) => !f.trashedAt && !f.archivedAt)
          const liveFolders = kids.folders.filter(usable).sort((a, b) => a.name.localeCompare(b.name))
          folders.push({
            folder: folderView(folder),
            path: [MY_DRIVE.label, ...path].join(' / '),
            files: liveFiles.length,
            sample: [...liveFolders.map((f) => `${f.name}/`), ...liveFiles.map((f) => f.name)].slice(0, opts.sampleNames),
          })
          next.push(...liveFolders.map((f) => ({ folder: f, path: [...path, f.name] })))
        }
        level = next
      }
      return { files: loose.slice(0, opts.fileLimit).map(fileView), moreFiles: loose.length > opts.fileLimit, folders }
    },

    /**
     * Files "suggest what to archive" may put to the model, selected by plain
     * facts (never by meaning): ones the actor can edit, last changed before
     * the cut-off, not trashed or archived (nor inside an archived or trashed
     * folder), not a conversation's attachment nor a read-only source item; oldest first, at most
     * `limit` (`more` says there were others).
     */
    async archiveCandidates(
      actor: Actor,
      opts: { changedBefore: Date; limit: number },
    ): Promise<{ candidates: ArchiveCandidate[]; more: boolean }> {
      const candidates: ArchiveCandidate[] = []
      for (const f of await store.filesChangedBefore(opts.changedBefore)) {
        if (f.ownerId === MESSAGES_SYSTEM_OWNER || f.source !== null) continue
        const chain = await chainFrom(f.folderId)
        if (
          chain.some(
            (c) =>
              c.trashedAt ||
              c.archivedAt ||
              c.ownerId === MESSAGES_SYSTEM_OWNER ||
              c.source !== null,
          )
        )
          continue
        if (!(await allows(actor, 'file', f, 'edit'))) continue
        if (candidates.length >= opts.limit) return { candidates, more: true }
        const { root, path } = await pathFor(actor, [...chain].reverse(), f)
        // At the top level "beside it" means the same person's own top-level files.
        const beside = (await store.children(f.folderId)).files.filter(
          (k) => !k.trashedAt && !k.archivedAt && (f.folderId !== null || k.ownerId === f.ownerId),
        )
        candidates.push({
          file: {
            ...fileView(f),
            canEdit: true,
            canManage: await allows(actor, 'file', f, 'manage'),
          },
          createdAt: f.createdAt,
          root,
          path,
          folder: {
            files: beside.length,
            newestChange: new Date(Math.max(...beside.map((k) => k.updatedAt.getTime()))),
          },
        })
      }
      return { candidates, more: false }
    },

    async getGrants(actor: Actor, type: ItemType, id: string): Promise<Grant[]> {
      await requireItem(actor, type, id, 'manage')
      return access.listGrants(type, id)
    },

    async setGrants(
      actor: Actor,
      type: ItemType,
      id: string,
      entries: Array<{ subject: GrantSubject; level: AccessLevel }>,
    ): Promise<Grant[]> {
      const item = await requireItem(actor, type, id, 'manage')
      const seen = new Set<string>()
      const grants: Grant[] = []
      for (const e of entries) {
        const key =
          e.subject.kind === 'user'
            ? `u:${e.subject.userId}`
            : e.subject.kind === 'group'
              ? `g:${e.subject.groupId}`
              : 'c'
        if (seen.has(key))
          throw new DriveError('invalid', 'Each person or group can be named once.')
        seen.add(key)
        grants.push({ resourceType: type, resourceId: id, subject: e.subject, level: e.level })
      }
      try {
        await access.setGrants(
          ownerIdOf(actor),
          type,
          id,
          grants,
          (await chainFrom(parentOf(item))).map((f) => f.id),
        )
      } catch (err) {
        // The contract's validation (no such member/group): a plain sentence for the dialog.
        if (err instanceof Error && (err as { code?: string }).code === 'invalid_grant')
          throw new DriveError('invalid', err.message)
        throw err
      }
      return access.listGrants(type, id)
    },

    shareTargets: () => access.shareTargets(),

    storageBytes: () => store.storageBytes(),
  }
  return service

  async function view(type: ItemType, id: string): Promise<ItemView> {
    const item = await load(type, id)
    if (!item) throw new Error(`drive ${type} ${id} vanished`)
    return type === 'folder' ? folderView(item as DriveFolder) : fileView(item as DriveFile)
  }
}

export type DriveService = ReturnType<typeof createDriveService>
