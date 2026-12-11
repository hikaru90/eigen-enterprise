import type { BrainAudience, BrainItem } from '$lib/server/brain/intake/types'
import type { DesiredSource, ReconcileResult } from '$lib/server/brain/intake/reconcile'
import type { AppDatabase } from '$lib/server/db/context'
import type { Grant } from './access-port'
import { isHtmlFile, isTextFile, officeKind } from './preview'
import type { DriveFile, DriveFolder } from './store'

/**
 * Drive's reports to the company brain (plan/phase-brain-wiki.md W1): every file whose text can be
 * read — Markdown, CSV, plain text and the office files (PDF, Word, PowerPoint, Excel, through the
 * office parsers, eigen-sdk/official/office/text.ts) — with its real audience, from the access contract's grants
 * on the file and every folder above it:
 * - a whole-company grant anywhere on the chain → `company`;
 * - grants to people or groups → `members` (those people, the groups' members and the owner);
 * - no grant → `owner`.
 *
 * Drive changes come from many places (saves, uploads, renames, moves, trash, restore, purge, and
 * grants set on the file or on any folder above it, group membership), so Drive is reconciled
 * instead of reported at each write: `reconcileDriveBrain` runs on Drive's module tick (at most once
 * a minute) and diffs every file against the intake (src/lib/server/brain/intake/reconcile.ts):
 * new and changed files (a new revision bumps updated_at, the version) are upserts, a changed
 * audience (narrowing included: company → private reaches the intake as an owner audience) is an
 * upsert at the next version, a trashed or deleted file is a delete. `brain.intake_backfill` runs
 * the same reconcile.
 *
 * Not reported: HTML pages (artifacts, markup rather than prose), read-only source copies (a GitHub
 * repository mirrored into Drive, plan/github-drive.md: code, not company writing), files over
 * DRIVE_BRAIN_MAX_BYTES, and files whose text cannot be extracted.
 */

export const DRIVE_BRAIN_KINDS = ['file'] as const
const MODULE = 'drive'
const KIND = 'file'

/** Larger files are not read for the brain (a PDF this size is a scan or a book, not a company note). */
export const DRIVE_BRAIN_MAX_BYTES = 25 * 1024 * 1024
/** Extracted text over this is not reported: the item would be no use to a compiler as one piece. */
export const DRIVE_BRAIN_MAX_TEXT_BYTES = 1024 * 1024
/** The reconcile runs at most this often on the tick. */
export const DRIVE_BRAIN_RECONCILE_EVERY_MS = 60_000

/** Whether the brain reads this file's text (by its format, never by its content). */
export function driveBrainReadable(file: Pick<DriveFile, 'name' | 'mime' | 'size'>): boolean {
  if (file.size > DRIVE_BRAIN_MAX_BYTES) return false
  if (officeKind(file.name, file.mime) !== null) return true
  return isTextFile(file.name, file.mime) && !isHtmlFile(file.name)
}

/**
 * A file's audience from the grants on it and on every folder above it (`chain`, any order), and
 * the members of each group. Any whole-company grant makes it company; otherwise the people named
 * (directly or through a group) plus the owner; nobody named → the owner alone.
 */
export function driveFileAudience(
  file: Pick<DriveFile, 'id' | 'ownerId'>,
  chain: readonly string[],
  grantsOn: (type: 'file' | 'folder', id: string) => readonly Grant[],
  groupMembers: (groupId: string) => readonly string[],
): BrainAudience {
  const grants = [...grantsOn('file', file.id), ...chain.flatMap((id) => grantsOn('folder', id))]
  if (grants.some((g) => g.subject.kind === 'company')) return { kind: 'company' }
  const people = new Set<string>()
  for (const g of grants) {
    if (g.subject.kind === 'user') people.add(g.subject.userId)
    else if (g.subject.kind === 'group') for (const u of groupMembers(g.subject.groupId)) people.add(u)
  }
  people.delete(file.ownerId)
  if (people.size === 0) return { kind: 'owner' }
  return { kind: 'members', userIds: [file.ownerId, ...[...people].sort()] }
}

export type DriveBrainDeps = {
  /** Every folder and file (trashed ones included). */
  listAll: () => Promise<{ folders: DriveFolder[]; files: DriveFile[] }>
  /** Direct grants on these Drive items. */
  grantsOn: (resources: ReadonlyArray<{ resourceType: 'folder' | 'file'; resourceId: string }>) => Promise<Grant[]>
  groups: () => Promise<Array<{ id: string; memberIds: string[] }>>
  /** A file's text as Drive reads it (office files through the parsers); throws when it cannot. */
  readText: (fileId: string) => Promise<string>
  reconcile: (args: {
    sourceModule: string
    sourceKind: string
    desired: DesiredSource[]
    build: (source: DesiredSource, version: number) => Promise<BrainItem | null>
    db?: AppDatabase
  }) => Promise<ReconcileResult>
  log: (message: string, fields: Record<string, unknown>) => void
  db?: AppDatabase
}

const GRANT_CHUNK = 1_000

/** Files that could not be read, by `id@updated_at`, so they are not re-read every tick. */
const unreadable = new Set<string>()

/** Reconciles every Drive file into the intake (see the module comment). */
export async function reconcileDriveBrain(deps: DriveBrainDeps): Promise<ReconcileResult> {
  const { folders, files } = await deps.listAll()
  const folderById = new Map(folders.map((f) => [f.id, f]))
  const chainOf = (folderId: string | null): DriveFolder[] => {
    const chain: DriveFolder[] = []
    const seen = new Set<string>()
    for (let id = folderId; id !== null; ) {
      const f = folderById.get(id)
      if (!f || seen.has(id)) break
      seen.add(id)
      chain.push(f)
      id = f.parentId
    }
    return chain
  }

  const candidates: Array<{ file: DriveFile; chain: DriveFolder[] }> = []
  for (const file of files) {
    if (file.trashedAt || file.source !== null || !driveBrainReadable(file)) continue
    const chain = chainOf(file.folderId)
    if (chain.some((f) => f.trashedAt !== null || f.source !== null)) continue
    candidates.push({ file, chain })
  }

  const resources = [
    ...candidates.map((c) => ({ resourceType: 'file' as const, resourceId: c.file.id })),
    ...[...new Set(candidates.flatMap((c) => c.chain.map((f) => f.id)))].map((id) => ({ resourceType: 'folder' as const, resourceId: id })),
  ]
  const grants: Grant[] = []
  for (let i = 0; i < resources.length; i += GRANT_CHUNK) grants.push(...(await deps.grantsOn(resources.slice(i, i + GRANT_CHUNK))))
  const grantsBy = new Map<string, Grant[]>()
  for (const g of grants) {
    const k = `${g.resourceType}:${g.resourceId}`
    grantsBy.set(k, [...(grantsBy.get(k) ?? []), g])
  }
  const members = new Map((await deps.groups()).map((g) => [g.id, g.memberIds]))

  const byId = new Map(candidates.map((c) => [c.file.id, c.file]))
  const desired: DesiredSource[] = candidates.map(({ file, chain }) => ({
    sourceId: file.id,
    contentVersion: file.updatedAt.getTime(),
    ownerUserId: file.ownerId,
    audience: driveFileAudience(
      file,
      chain.map((f) => f.id),
      (type, id) => grantsBy.get(`${type}:${id}`) ?? [],
      (groupId) => members.get(groupId) ?? [],
    ),
  }))

  return deps.reconcile({
    sourceModule: MODULE,
    sourceKind: KIND,
    desired,
    db: deps.db,
    build: async (source, version) => {
      const file = byId.get(source.sourceId)!
      const mark = `${file.id}@${file.updatedAt.getTime()}`
      if (unreadable.has(mark)) return null
      let text: string
      try {
        text = await deps.readText(file.id)
      } catch (err) {
        unreadable.add(mark)
        deps.log('[drive] brain: file text could not be read; not reported', { fileId: file.id, message: err instanceof Error ? err.message : String(err) })
        return null
      }
      if (new TextEncoder().encode(text).byteLength > DRIVE_BRAIN_MAX_TEXT_BYTES) {
        unreadable.add(mark)
        deps.log('[drive] brain: file text too large; not reported', { fileId: file.id })
        return null
      }
      return {
        sourceModule: MODULE,
        sourceKind: KIND,
        sourceId: file.id,
        version,
        ownerUserId: file.ownerId,
        audience: source.audience,
        title: file.name,
        text,
        occurredAt: file.updatedAt,
        ref: `/drive/file/${file.id}`,
      }
    },
  })
}

/** The live deps: Drive's store and service (read as the system), the access contract's grants, the groups. */
export async function liveDriveBrainDeps(): Promise<DriveBrainDeps> {
  const [{ dbDriveStore }, { driveService }, { dbAccessStore }, { dbGroupStore }, { reconcileSources }] = await Promise.all([
    import('./db-store'),
    import('./index'),
    import('$lib/server/access/db-store'),
    import('$lib/server/members/groups-db-store'),
    import('$lib/server/brain/intake/reconcile'),
  ])
  const service = await driveService()
  // The id is service.ts BRAIN_SYSTEM_READER: the one agent besides Messages that reads DM attachments (for their participants).
  const system = { kind: 'agent', id: 'brain' } as const
  return {
    listAll: () => dbDriveStore.findByName(''),
    grantsOn: async (resources) => (await dbAccessStore.grantsOn(resources)) as Grant[],
    groups: () => dbGroupStore.listGroups(),
    readText: async (fileId) => (await service.readText(system, fileId, { maxBytes: DRIVE_BRAIN_MAX_TEXT_BYTES })).content,
    reconcile: reconcileSources,
    log: (message, fields) => console.error(message, fields),
  }
}

/** Drive's brain reconcile on its module tick: at most once a minute; a failure is logged, never thrown into the tick. */
export function createDriveBrainTick(deps: { run: () => Promise<ReconcileResult>; now: () => Date; log: (m: string, f: Record<string, unknown>) => void }) {
  let lastRun: number | null = null
  return async () => {
    const at = deps.now().getTime()
    if (lastRun !== null && at - lastRun < DRIVE_BRAIN_RECONCILE_EVERY_MS) return
    lastRun = at
    try {
      await deps.run()
    } catch (err) {
      deps.log('[drive] brain reconcile failed', { message: err instanceof Error ? err.message : String(err) })
    }
  }
}

export const tickDriveBrain = createDriveBrainTick({
  run: async () => reconcileDriveBrain(await liveDriveBrainDeps()),
  now: () => new Date(),
  log: (message, fields) => console.error(message, fields),
})
