import { randomUUID } from 'node:crypto'
import { and, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import type { FolderFitChoice, FolderFitInput } from './decision-kinds'
import { FOLDER_FIT_SAMPLE_NAMES } from './decision-kinds'
import { DriveError, type Actor, type DriveService, type ItemView } from './service'

/**
 * "Sort loose files into folders" (wish b6549cf1): too many files lie loose at the top of a
 * person's My drive. Refresh asks Jev, per loose file, which of the person's existing folders
 * it belongs in (decision kind drive.folder_fit: one call per file, one fits/does_not_fit
 * question per folder); the most confident `fits` becomes a pending suggestion, no `fits` is
 * "none" (no suggestion). Nothing moves until the person accepts — then the file moves and the
 * decision is labelled `fits`; dismissing labels it `does_not_fit` and that pair is not
 * suggested again. Plain facts pick what is asked about (folderSortCandidates); post-Jev code
 * only picks the highest confidence and persists.
 */

/** Loose files one refresh asks about (one Jev call each), newest first. */
export const FOLDER_SUGGEST_MAX_FILES = 20
/** Folders a file is compared with (one question each in its call). */
export const FOLDER_SUGGEST_MAX_FOLDERS = 40
/** Suggestions one accept or dismiss takes (accept all = every pending one, at most this many). */
export const FOLDER_SUGGEST_BATCH_MAX = 100

export type FolderSuggestionStatus = 'pending' | 'accepted' | 'dismissed'

export type FolderSuggestionRow = {
  id: string
  ownerId: string
  fileId: string
  folderId: string
  decisionId: string
  confidence: number
  status: FolderSuggestionStatus
  createdAt: Date
  decidedAt: Date | null
}

export type FolderSuggestionStore = {
  /** The owner's rows of that status. */
  byStatus(ownerId: string, status: FolderSuggestionStatus): Promise<FolderSuggestionRow[]>
  /** Drops the owner's pending rows and inserts these (one refresh's answer). */
  replacePending(ownerId: string, rows: FolderSuggestionRow[]): Promise<void>
  setStatus(ids: string[], status: Exclude<FolderSuggestionStatus, 'pending'>, at: Date): Promise<void>
}

/** One Jev call for one file: one result per item, in order. */
export type FolderFitDecide = (
  items: FolderFitInput[],
  ownerId: string,
) => Promise<Array<{ decisionId: string; choice: FolderFitChoice; confidence: number }>>

export type FolderSuggestDeps = {
  drive: DriveService
  store: FolderSuggestionStore
  decide: FolderFitDecide
  /** A person's accept/dismiss as the label of the decision (agreement in decisions.kinds). */
  label: (userId: string, decisionId: string, choice: FolderFitChoice) => Promise<void>
  now?: () => Date
}

export type FolderSuggestionView = {
  id: string
  file: ItemView
  folder: ItemView
  /** "My drive / Projects / Acme". */
  folderPath: string
  confidence: number
  createdAt: Date
}

export type FolderSuggestionErrors = Array<{ id: string; error: string }>

const ownerOf = (actor: Actor) => (actor.kind === 'user' ? actor.userId : actor.id)

async function candidates(drive: DriveService, actor: Actor, fileLimit: number) {
  return drive.folderSortCandidates(actor, { fileLimit, folderLimit: FOLDER_SUGGEST_MAX_FOLDERS, sampleNames: FOLDER_FIT_SAMPLE_NAMES })
}

/**
 * The person's pending suggestions that still apply: the file is still loose and the folder
 * still one of theirs (a file they moved or a folder they removed drops out).
 */
export async function listFolderSuggestions(deps: Pick<FolderSuggestDeps, 'drive' | 'store'>, actor: Actor): Promise<FolderSuggestionView[]> {
  const rows = await deps.store.byStatus(ownerOf(actor), 'pending')
  if (rows.length === 0) return []
  const now = await candidates(deps.drive, actor, Number.MAX_SAFE_INTEGER)
  const files = new Map(now.files.map((f) => [f.id, f]))
  const folders = new Map(now.folders.map((f) => [f.folder.id, f]))
  const out: FolderSuggestionView[] = []
  for (const r of rows) {
    const file = files.get(r.fileId)
    const target = folders.get(r.folderId)
    if (!file || !target) continue
    out.push({ id: r.id, file, folder: target.folder, folderPath: target.path, confidence: r.confidence, createdAt: r.createdAt })
  }
  return out.sort((a, b) => b.confidence - a.confidence)
}

export type FolderSuggestRefresh = {
  /** Loose files Jev was asked about. */
  considered: number
  /** More loose files than one refresh takes (the newest were asked about). */
  more: boolean
  /** Folders a file was compared with. */
  folders: number
  suggestions: FolderSuggestionView[]
}

/** Asks Jev afresh about the person's loose files; the pending suggestions are replaced by the answer. */
export async function refreshFolderSuggestions(deps: FolderSuggestDeps, actor: Actor): Promise<FolderSuggestRefresh> {
  const ownerId = ownerOf(actor)
  const at = (deps.now ?? (() => new Date()))()
  const { files, moreFiles, folders } = await candidates(deps.drive, actor, FOLDER_SUGGEST_MAX_FILES)
  const dismissed = new Set((await deps.store.byStatus(ownerId, 'dismissed')).map((r) => `${r.fileId}\u0000${r.folderId}`))
  const rows: FolderSuggestionRow[] = []
  let considered = 0
  if (folders.length > 0) {
    for (const file of files) {
      const open = folders.filter((t) => !dismissed.has(`${file.id}\u0000${t.folder.id}`))
      if (open.length === 0) continue
      considered++
      const items: FolderFitInput[] = open.map((t) => ({
        ownerId,
        file: { id: file.id, name: file.name, type: file.mime ?? null, dated: file.dated ? file.dated.at.toISOString().slice(0, 10) : null },
        folder: { id: t.folder.id, path: t.path, files: t.files, sample: t.sample },
      }))
      const answers = await deps.decide(items, ownerId)
      if (answers.length !== items.length) throw new Error(`drive.folder_fit answered ${answers.length} of ${items.length} folders for file ${file.id}.`)
      let best: { n: number; confidence: number } | null = null
      answers.forEach((a, n) => {
        if (a.choice === 'fits' && (!best || a.confidence > best.confidence)) best = { n, confidence: a.confidence }
      })
      if (!best) continue
      const { n, confidence } = best
      rows.push({
        id: randomUUID(),
        ownerId,
        fileId: file.id,
        folderId: open[n]!.folder.id,
        decisionId: answers[n]!.decisionId,
        confidence,
        status: 'pending',
        createdAt: at,
        decidedAt: null,
      })
    }
  }
  await deps.store.replacePending(ownerId, rows)
  return { considered, more: moreFiles, folders: folders.length, suggestions: await listFolderSuggestions(deps, actor) }
}

async function pendingOf(deps: FolderSuggestDeps, actor: Actor, ids: readonly string[]) {
  if (ids.length === 0) throw new DriveError('invalid', 'Name at least one suggestion.')
  if (ids.length > FOLDER_SUGGEST_BATCH_MAX) throw new DriveError('invalid', `At most ${FOLDER_SUGGEST_BATCH_MAX} suggestions at a time.`)
  const pending = new Map((await deps.store.byStatus(ownerOf(actor), 'pending')).map((r) => [r.id, r]))
  return ids.map((id) => ({ id, row: pending.get(id) ?? null }))
}

const GONE = 'This suggestion is no longer open (accepted, dismissed or replaced by a newer look).'

/** Moves each suggested file into its folder (the person's approval) and labels the decision `fits`. */
export async function acceptFolderSuggestions(
  deps: FolderSuggestDeps,
  actor: Actor,
  ids: readonly string[],
): Promise<{ moved: Array<{ id: string; file: ItemView; folderId: string }>; errors: FolderSuggestionErrors }> {
  const at = (deps.now ?? (() => new Date()))()
  const moved: Array<{ id: string; file: ItemView; folderId: string }> = []
  const errors: FolderSuggestionErrors = []
  for (const { id, row } of await pendingOf(deps, actor, ids)) {
    if (!row) {
      errors.push({ id, error: GONE })
      continue
    }
    try {
      const file = await deps.drive.move(actor, 'file', row.fileId, row.folderId)
      moved.push({ id, file, folderId: row.folderId })
    } catch (err) {
      if (!(err instanceof DriveError)) throw err
      errors.push({ id, error: err.message })
      continue
    }
    await deps.store.setStatus([id], 'accepted', at)
    await deps.label(ownerOf(actor), row.decisionId, 'fits')
  }
  return { moved, errors }
}

/** Drops the suggestions (nothing moves) and labels each decision `does_not_fit`. */
export async function dismissFolderSuggestions(
  deps: FolderSuggestDeps,
  actor: Actor,
  ids: readonly string[],
): Promise<{ dismissed: string[]; errors: FolderSuggestionErrors }> {
  const at = (deps.now ?? (() => new Date()))()
  const found = await pendingOf(deps, actor, ids)
  const rows = found.flatMap((f) => (f.row ? [f.row] : []))
  if (rows.length > 0) await deps.store.setStatus(rows.map((r) => r.id), 'dismissed', at)
  for (const r of rows) await deps.label(ownerOf(actor), r.decisionId, 'does_not_fit')
  return { dismissed: rows.map((r) => r.id), errors: found.filter((f) => !f.row).map((f) => ({ id: f.id, error: GONE })) }
}

export function memoryFolderSuggestionStore(): FolderSuggestionStore & { rows(): FolderSuggestionRow[] } {
  let all: FolderSuggestionRow[] = []
  return {
    rows: () => all.map((r) => ({ ...r })),
    async byStatus(ownerId, status) {
      return all.filter((r) => r.ownerId === ownerId && r.status === status).map((r) => ({ ...r }))
    },
    async replacePending(ownerId, rows) {
      all = [...all.filter((r) => !(r.ownerId === ownerId && r.status === 'pending')), ...rows.map((r) => ({ ...r }))]
    },
    async setStatus(ids, status, at) {
      const set = new Set(ids)
      all = all.map((r) => (set.has(r.id) ? { ...r, status, decidedAt: at } : r))
    },
  }
}

/** Postgres (drive_folder_suggestion, migration 0207). */
export function dbFolderSuggestionStore(): FolderSuggestionStore {
  const handles = async () => {
    const [{ driveDb }, { driveFolderSuggestion: t }] = await Promise.all([import('./db'), import('$lib/server/db/drive.schema')])
    return { db: await driveDb(), t }
  }
  return {
    async byStatus(ownerId, status) {
      const { db, t } = await handles()
      return (await db.select().from(t).where(and(eq(t.ownerId, ownerId), eq(t.status, status)))) as FolderSuggestionRow[]
    },
    async replacePending(ownerId, rows) {
      const { db, t } = await handles()
      await db.transaction(async (tx) => {
        await tx.delete(t).where(and(eq(t.ownerId, ownerId), eq(t.status, 'pending')))
        if (rows.length > 0) await tx.insert(t).values(rows)
      })
    },
    async setStatus(ids, status, at) {
      if (ids.length === 0) return
      const { db, t } = await handles()
      await db.update(t).set({ status, decidedAt: at }).where(inArray(t.id, ids))
    },
  }
}

/** Live: Jev through decideMany (enforced, no current judge), billed to the owner. */
export const liveFolderFitDecide: FolderFitDecide = async (items, ownerId) => {
  const [{ decideMany }, { driveFolderFit }] = await Promise.all([import('$lib/server/decisions/decide'), import('./decision-kinds')])
  const results = await decideMany(
    driveFolderFit,
    items.map((input) => ({ input, subjectUserId: ownerId })),
    { requestedBy: ownerId, judge: { none: true } },
  )
  return results.map((r) => {
    if (r.outcome !== 'decided') throw new Error(`drive.folder_fit: Jev gave no answer (${r.outcome}).`)
    const fits = r.distribution?.fits
    if (typeof fits !== 'number') throw new Error('drive.folder_fit: Jev gave no confidence for "fits".')
    return { decisionId: r.decisionId, choice: r.choice, confidence: r.choice === 'fits' ? (r.confidence ?? fits) : fits }
  })
}

export const liveFolderFitLabel: FolderSuggestDeps['label'] = async (userId, decisionId, choice) => {
  const { liveDecisionsPort } = await import('$lib/server/decisions/live')
  await liveDecisionsPort.label(userId, decisionId, choice)
}

/** The live wiring the Drive pages use (the tools build the same from their deps). */
export async function liveFolderSuggestDeps(): Promise<FolderSuggestDeps> {
  const { driveService } = await import('./index')
  return { drive: await driveService(), store: dbFolderSuggestionStore(), decide: liveFolderFitDecide, label: liveFolderFitLabel }
}

/** POST body of the accept and dismiss pages: { ids }. */
export const folderSuggestionIdsBody = z.object({ ids: z.array(z.string().min(1)).min(1).max(FOLDER_SUGGEST_BATCH_MAX) }).strict()
