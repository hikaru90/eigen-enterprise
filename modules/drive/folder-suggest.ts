import { randomUUID } from 'node:crypto'
import { and, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import { parseLlmJsonPayload } from '$lib/server/memory/llm-json-content'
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
 *
 * New folders (wish: "also create and suggest new folders for loose files"): the loose files
 * Jev fit into NO existing folder (all `does_not_fit` — Jev's closed-set answer decides
 * "existing vs new") are grouped by their embeddings (vectors: name, type, date — never
 * content; complete-link, every pair at least NEW_FOLDER_SIMILARITY alike, at least
 * NEW_FOLDER_MIN_FILES files). The LLM then only WRITES each group's folder name (one gateway
 * call for all groups); it decides nothing. A new-folder suggestion is a folder at the top of My
 * drive (where the loose files lie) plus its files. Accepting creates it (drive.create_folder's
 * path: the creator owns it, no extra sharing) and moves the files in — or, when a top-level
 * folder of exactly that name of the person's appeared meanwhile, uses that one (`reused`)
 * instead of making a twin. Files moved away meanwhile are reported, the rest still move.
 * Dismissing creates nothing; a group whose files all lie in a dismissed group is not
 * suggested again.
 */

/** Loose files one refresh asks about (one Jev call each), newest first. */
export const FOLDER_SUGGEST_MAX_FILES = 20
/** Folders a file is compared with (one question each in its call). */
export const FOLDER_SUGGEST_MAX_FOLDERS = 40
/** Suggestions one accept or dismiss takes (accept all = every pending one, at most this many). */
export const FOLDER_SUGGEST_BATCH_MAX = 100
/** Cosine similarity every pair of files in one new-folder group reaches at least. */
export const NEW_FOLDER_SIMILARITY = 0.8
/** Files a new folder is suggested for at least (a lone file is no group). */
export const NEW_FOLDER_MIN_FILES = 2
/** Where a new folder is made: the top of My drive, where loose files lie. */
export const NEW_FOLDER_PARENT_PATH = 'My drive'
const NAME_MAX = 80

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

/** "Make folder `name` at the top of My drive and move these loose files in." */
export type NewFolderSuggestionRow = {
  id: string
  ownerId: string
  name: string
  fileIds: string[]
  status: FolderSuggestionStatus
  /** The folder accepting made or reused. */
  folderId: string | null
  createdAt: Date
  decidedAt: Date | null
}

export type FolderSuggestionStore = {
  /** The owner's rows of that status. */
  byStatus(ownerId: string, status: FolderSuggestionStatus): Promise<FolderSuggestionRow[]>
  newByStatus(ownerId: string, status: FolderSuggestionStatus): Promise<NewFolderSuggestionRow[]>
  /** Drops the owner's pending rows of both kinds and inserts these (one refresh's answer). */
  replacePending(ownerId: string, rows: FolderSuggestionRow[], newRows: NewFolderSuggestionRow[]): Promise<void>
  setStatus(ids: string[], status: Exclude<FolderSuggestionStatus, 'pending'>, at: Date): Promise<void>
  setNewStatus(ids: string[], status: Exclude<FolderSuggestionStatus, 'pending'>, at: Date, folderId: string | null): Promise<void>
}

/** Vectors for texts (one per text, in order), billed to the owner. */
export type NewFolderEmbed = (texts: string[], ownerId: string) => Promise<number[][]>
/** The LLM writes one folder name per group, in order (it only writes; the grouping is done). */
export type NewFolderName = (
  groups: Array<{ files: Array<{ name: string; type: string | null; dated: string | null }> }>,
  ownerId: string,
) => Promise<string[]>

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
  embed: NewFolderEmbed
  nameFolders: NewFolderName
  now?: () => Date
}

export type NewFolderSuggestionView = {
  id: string
  /** The folder's name the LLM wrote. */
  name: string
  /** Where it is made: "My drive". */
  parentPath: string
  /** The loose files that move in (only those still loose). */
  files: ItemView[]
  createdAt: Date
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

/** The person's pending new-folder suggestions with at least NEW_FOLDER_MIN_FILES files still loose. */
export async function listNewFolderSuggestions(deps: Pick<FolderSuggestDeps, 'drive' | 'store'>, actor: Actor): Promise<NewFolderSuggestionView[]> {
  const rows = await deps.store.newByStatus(ownerOf(actor), 'pending')
  if (rows.length === 0) return []
  const loose = new Map((await candidates(deps.drive, actor, Number.MAX_SAFE_INTEGER)).files.map((f) => [f.id, f]))
  const out: NewFolderSuggestionView[] = []
  for (const r of rows) {
    const files = r.fileIds.flatMap((id) => (loose.has(id) ? [loose.get(id)!] : []))
    if (files.length < NEW_FOLDER_MIN_FILES) continue
    out.push({ id: r.id, name: r.name, parentPath: NEW_FOLDER_PARENT_PATH, files, createdAt: r.createdAt })
  }
  return out.sort((a, b) => b.files.length - a.files.length)
}

const fileFacts = (f: ItemView) => ({ name: f.name, type: f.mime ?? null, dated: f.dated ? f.dated.at.toISOString().slice(0, 10) : null })
const embedText = (f: ItemView) => {
  const x = fileFacts(f)
  return [`Name: ${x.name}`, `Type: ${x.type ?? '(unknown)'}`, `Dated: ${x.dated ?? '(unknown)'}`].join('\n')
}

function cosine(a: number[], b: number[]): number {
  let dot = 0
  let na = 0
  let nb = 0
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0
    const y = b[i] ?? 0
    dot += x * y
    na += x * x
    nb += y * y
  }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb)
}

/** Complete-link grouping: a file joins the first group whose every member is NEW_FOLDER_SIMILARITY alike. */
export function groupByVectors(vectors: number[][]): number[][] {
  const groups: number[][] = []
  vectors.forEach((v, i) => {
    const home = groups.find((g) => g.every((j) => cosine(v, vectors[j]!) >= NEW_FOLDER_SIMILARITY))
    if (home) home.push(i)
    else groups.push([i])
  })
  return groups.filter((g) => g.length >= NEW_FOLDER_MIN_FILES)
}

/** A folder name as Drive takes it (create_folder's rules), else a loud error. */
function folderName(raw: unknown): string {
  const name = typeof raw === 'string' ? raw.trim() : ''
  if (!name || name.length > NAME_MAX || /[/\\]/.test(name) || name === '.' || name === '..') {
    throw new Error(`The AI wrote no usable folder name (${JSON.stringify(raw)}).`)
  }
  return name
}

/** The naming call's JSON: {"names": [...]} with exactly one usable name per group. */
export function parseFolderNames(content: string, groups: number): string[] {
  let parsed: unknown
  try {
    parsed = parseLlmJsonPayload(content)
  } catch {
    throw new Error('The folder name answer is not JSON.')
  }
  const names = (parsed as { names?: unknown })?.names
  if (!Array.isArray(names) || names.length !== groups) throw new Error(`Expected ${groups} folder names, got ${Array.isArray(names) ? names.length : 'none'}.`)
  return names.map(folderName)
}

export type FolderSuggestRefresh = {
  /** Loose files Jev was asked about. */
  considered: number
  /** More loose files than one refresh takes (the newest were asked about). */
  more: boolean
  /** Folders a file was compared with. */
  folders: number
  suggestions: FolderSuggestionView[]
  /** New folders suggested for loose files no existing folder fits. */
  newFolders: NewFolderSuggestionView[]
}

/** Asks Jev afresh about the person's loose files; the pending suggestions are replaced by the answer. */
export async function refreshFolderSuggestions(deps: FolderSuggestDeps, actor: Actor): Promise<FolderSuggestRefresh> {
  const ownerId = ownerOf(actor)
  const at = (deps.now ?? (() => new Date()))()
  const { files, moreFiles, folders } = await candidates(deps.drive, actor, FOLDER_SUGGEST_MAX_FILES)
  const dismissed = new Set((await deps.store.byStatus(ownerId, 'dismissed')).map((r) => `${r.fileId}\u0000${r.folderId}`))
  const rows: FolderSuggestionRow[] = []
  /** Files Jev fit into no existing folder (or there is none): the ones a new folder may take. */
  const homeless: ItemView[] = []
  let considered = 0
  for (const file of files) {
    const open = folders.filter((t) => !dismissed.has(`${file.id}\u0000${t.folder.id}`))
    if (open.length === 0) {
      if (folders.length === 0) homeless.push(file)
      continue
    }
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
    if (!best) {
      homeless.push(file)
      continue
    }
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
  const newRows = await newFolderRows(deps, ownerId, homeless, at)
  await deps.store.replacePending(ownerId, rows, newRows)
  return {
    considered,
    more: moreFiles,
    folders: folders.length,
    suggestions: await listFolderSuggestions(deps, actor),
    newFolders: await listNewFolderSuggestions(deps, actor),
  }
}

async function newFolderRows(deps: FolderSuggestDeps, ownerId: string, homeless: ItemView[], at: Date): Promise<NewFolderSuggestionRow[]> {
  if (homeless.length < NEW_FOLDER_MIN_FILES) return []
  const vectors = await deps.embed(homeless.map(embedText), ownerId)
  if (vectors.length !== homeless.length) throw new Error(`Embeddings answered ${vectors.length} of ${homeless.length} loose files.`)
  const dismissed = (await deps.store.newByStatus(ownerId, 'dismissed')).map((r) => new Set(r.fileIds))
  const groups = groupByVectors(vectors)
    .map((g) => g.map((i) => homeless[i]!))
    .filter((g) => !dismissed.some((d) => g.every((f) => d.has(f.id))))
  if (groups.length === 0) return []
  const names = await deps.nameFolders(groups.map((g) => ({ files: g.map(fileFacts) })), ownerId)
  if (names.length !== groups.length) throw new Error(`The AI wrote ${names.length} folder names for ${groups.length} groups.`)
  return groups.map((g, n) => ({
    id: randomUUID(),
    ownerId,
    name: folderName(names[n]),
    fileIds: g.map((f) => f.id),
    status: 'pending' as const,
    folderId: null,
    createdAt: at,
    decidedAt: null,
  }))
}

async function pendingOf(deps: FolderSuggestDeps, actor: Actor, ids: readonly string[]) {
  if (ids.length === 0) throw new DriveError('invalid', 'Name at least one suggestion.')
  if (ids.length > FOLDER_SUGGEST_BATCH_MAX) throw new DriveError('invalid', `At most ${FOLDER_SUGGEST_BATCH_MAX} suggestions at a time.`)
  const pending = new Map((await deps.store.byStatus(ownerOf(actor), 'pending')).map((r) => [r.id, r]))
  const pendingNew = new Map((await deps.store.newByStatus(ownerOf(actor), 'pending')).map((r) => [r.id, r]))
  return ids.map((id) => ({ id, row: pending.get(id) ?? null, newRow: pendingNew.get(id) ?? null }))
}

const GONE = 'This suggestion is no longer open (accepted, dismissed or replaced by a newer look).'

/** Moves each suggested file into its folder (the person's approval) and labels the decision `fits`. */
export async function acceptFolderSuggestions(
  deps: FolderSuggestDeps,
  actor: Actor,
  ids: readonly string[],
): Promise<{
  moved: Array<{ id: string; file: ItemView; folderId: string }>
  createdFolders: Array<{ id: string; folder: ItemView; reused: boolean }>
  errors: FolderSuggestionErrors
}> {
  const at = (deps.now ?? (() => new Date()))()
  const moved: Array<{ id: string; file: ItemView; folderId: string }> = []
  const createdFolders: Array<{ id: string; folder: ItemView; reused: boolean }> = []
  const errors: FolderSuggestionErrors = []
  for (const { id, row, newRow } of await pendingOf(deps, actor, ids)) {
    if (newRow) {
      await acceptNewFolder(deps, actor, newRow, at, { moved, createdFolders, errors })
      continue
    }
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
  return { moved, createdFolders, errors }
}

async function acceptNewFolder(
  deps: FolderSuggestDeps,
  actor: Actor,
  row: NewFolderSuggestionRow,
  at: Date,
  out: {
    moved: Array<{ id: string; file: ItemView; folderId: string }>
    createdFolders: Array<{ id: string; folder: ItemView; reused: boolean }>
    errors: FolderSuggestionErrors
  },
) {
  const now = await candidates(deps.drive, actor, Number.MAX_SAFE_INTEGER)
  const loose = new Set(now.files.map((f) => f.id))
  // Exact-name match is a path fact (Drive paths compare names exactly), not a judgment.
  const twin = now.folders.find((t) => t.folder.parentId === null && t.folder.name === row.name)
  let folder: ItemView
  try {
    folder = twin ? twin.folder : await deps.drive.createFolder(actor, null, row.name)
  } catch (err) {
    if (!(err instanceof DriveError)) throw err
    out.errors.push({ id: row.id, error: err.message })
    return
  }
  out.createdFolders.push({ id: row.id, folder, reused: Boolean(twin) })
  for (const fileId of row.fileIds) {
    if (!loose.has(fileId)) {
      out.errors.push({ id: row.id, error: `A file of the suggested folder “${row.name}” is no longer loose in My drive, so it stayed where it is.` })
      continue
    }
    try {
      const file = await deps.drive.move(actor, 'file', fileId, folder.id)
      out.moved.push({ id: row.id, file, folderId: folder.id })
    } catch (err) {
      if (!(err instanceof DriveError)) throw err
      out.errors.push({ id: row.id, error: err.message })
    }
  }
  await deps.store.setNewStatus([row.id], 'accepted', at, folder.id)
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
  const newIds = found.flatMap((f) => (f.newRow ? [f.newRow.id] : []))
  if (rows.length > 0) await deps.store.setStatus(rows.map((r) => r.id), 'dismissed', at)
  if (newIds.length > 0) await deps.store.setNewStatus(newIds, 'dismissed', at, null)
  for (const r of rows) await deps.label(ownerOf(actor), r.decisionId, 'does_not_fit')
  return {
    dismissed: found.flatMap((f) => (f.row || f.newRow ? [f.id] : [])),
    errors: found.filter((f) => !f.row && !f.newRow).map((f) => ({ id: f.id, error: GONE })),
  }
}

export function memoryFolderSuggestionStore(): FolderSuggestionStore & { rows(): FolderSuggestionRow[]; newRows(): NewFolderSuggestionRow[] } {
  let all: FolderSuggestionRow[] = []
  let allNew: NewFolderSuggestionRow[] = []
  return {
    rows: () => all.map((r) => ({ ...r })),
    newRows: () => allNew.map((r) => ({ ...r, fileIds: [...r.fileIds] })),
    async byStatus(ownerId, status) {
      return all.filter((r) => r.ownerId === ownerId && r.status === status).map((r) => ({ ...r }))
    },
    async newByStatus(ownerId, status) {
      return allNew.filter((r) => r.ownerId === ownerId && r.status === status).map((r) => ({ ...r, fileIds: [...r.fileIds] }))
    },
    async replacePending(ownerId, rows, newRows) {
      all = [...all.filter((r) => !(r.ownerId === ownerId && r.status === 'pending')), ...rows.map((r) => ({ ...r }))]
      allNew = [...allNew.filter((r) => !(r.ownerId === ownerId && r.status === 'pending')), ...newRows.map((r) => ({ ...r, fileIds: [...r.fileIds] }))]
    },
    async setStatus(ids, status, at) {
      const set = new Set(ids)
      all = all.map((r) => (set.has(r.id) ? { ...r, status, decidedAt: at } : r))
    },
    async setNewStatus(ids, status, at, folderId) {
      const set = new Set(ids)
      allNew = allNew.map((r) => (set.has(r.id) ? { ...r, status, decidedAt: at, folderId } : r))
    },
  }
}

/** Postgres (drive_folder_suggestion, migration 0209; drive_new_folder_suggestion, 0243). */
export function dbFolderSuggestionStore(): FolderSuggestionStore {
  const handles = async () => {
    const [{ driveDb }, { driveFolderSuggestion: t, driveNewFolderSuggestion: n }] = await Promise.all([import('./db'), import('$lib/server/db/drive.schema')])
    return { db: await driveDb(), t, n }
  }
  return {
    async byStatus(ownerId, status) {
      const { db, t } = await handles()
      return (await db.select().from(t).where(and(eq(t.ownerId, ownerId), eq(t.status, status)))) as FolderSuggestionRow[]
    },
    async newByStatus(ownerId, status) {
      const { db, n } = await handles()
      return (await db.select().from(n).where(and(eq(n.ownerId, ownerId), eq(n.status, status)))) as NewFolderSuggestionRow[]
    },
    async replacePending(ownerId, rows, newRows) {
      const { db, t, n } = await handles()
      await db.transaction(async (tx) => {
        await tx.delete(t).where(and(eq(t.ownerId, ownerId), eq(t.status, 'pending')))
        await tx.delete(n).where(and(eq(n.ownerId, ownerId), eq(n.status, 'pending')))
        if (rows.length > 0) await tx.insert(t).values(rows)
        if (newRows.length > 0) await tx.insert(n).values(newRows)
      })
    },
    async setStatus(ids, status, at) {
      if (ids.length === 0) return
      const { db, t } = await handles()
      await db.update(t).set({ status, decidedAt: at }).where(inArray(t.id, ids))
    },
    async setNewStatus(ids, status, at, folderId) {
      if (ids.length === 0) return
      const { db, n } = await handles()
      await db.update(n).set({ status, decidedAt: at, folderId }).where(inArray(n.id, ids))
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

/** Live: one gateway embedding call for the loose files, on the company's provider, billed to the owner. */
export const liveNewFolderEmbed: NewFolderEmbed = async (texts, ownerId) => {
  const [{ createThoughtEmbeddings }, { onCompanyProvider }] = await Promise.all([import('$lib/server/llm/embedding'), import('$lib/server/llm/company-provider')])
  return onCompanyProvider(() => createThoughtEmbeddings(ownerId, texts, 'drive.folder_suggest'))
}

const NAME_MAX_ATTEMPTS = 3

/** Live: one gateway chat call writes every group's name, in the owner's language. Unreadable after NAME_MAX_ATTEMPTS: a loud error. */
export const liveNewFolderName: NewFolderName = async (groups, ownerId) => {
  const [{ liveSuggestChat, gatewayError }, { extractChatContent }, { userOutputLanguage }, { languageName }] = await Promise.all([
    import('./archive-suggest'),
    import('$lib/server/ontology/llm-json'),
    import('$lib/server/llm/user-language'),
    import('$lib/server/llm/output-language'),
  ])
  const language = languageName(await userOutputLanguage(ownerId))
  const listed = groups
    .map((g, n) => [`Group ${n + 1}:`, ...g.files.map((f) => `- ${f.name} (type: ${f.type ?? 'unknown'}, dated: ${f.dated ?? 'unknown'})`)].join('\n'))
    .join('\n\n')
  const messages = [
    {
      role: 'system' as const,
      content: `A member's loose Drive files have been grouped already. Write a short folder name for each group (1 to 4 words, at most ${NAME_MAX} characters, no / or \\) that says what the files have in common, as a person would name such a folder. Write the names in ${language}. Answer only JSON: {"names": ["…", …]} with exactly one name per group, in the groups' order.`,
    },
    { role: 'user' as const, content: listed },
  ]
  let last = ''
  for (let attempt = 1; attempt <= NAME_MAX_ATTEMPTS; attempt++) {
    let response: unknown
    try {
      response = await liveSuggestChat({ userId: ownerId, messages, temperature: 0, task: 'drive.folder_suggest', responseFormat: 'json_object' })
    } catch (err) {
      throw gatewayError(err)
    }
    try {
      return parseFolderNames(extractChatContent(response), groups.length)
    } catch (err) {
      last = err instanceof Error ? err.message : String(err)
    }
  }
  throw new DriveError('upstream', `The AI’s folder names couldn’t be read (${NAME_MAX_ATTEMPTS} tries: ${last}). Try again.`)
}

/** The live wiring the Drive pages use (the tools build the same from their deps). */
export async function liveFolderSuggestDeps(): Promise<FolderSuggestDeps> {
  const { driveService } = await import('./index')
  return {
    drive: await driveService(),
    store: dbFolderSuggestionStore(),
    decide: liveFolderFitDecide,
    label: liveFolderFitLabel,
    embed: liveNewFolderEmbed,
    nameFolders: liveNewFolderName,
  }
}

/** POST body of the accept and dismiss pages: { ids }. */
export const folderSuggestionIdsBody = z.object({ ids: z.array(z.string().min(1)).min(1).max(FOLDER_SUGGEST_BATCH_MAX) }).strict()
