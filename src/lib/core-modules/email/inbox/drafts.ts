import type { DraftAttachmentRow, DraftFile, DraftRow } from './draft-store'
import type { InboxDeps } from './service'
import type { ComposeMode } from './types'
import {
  checkAttachments,
  cleanContentType,
  MAX_BODY_CHARS,
  MAX_SUBJECT_CHARS,
  sanitizeFilename,
} from './compose'
import { InboxError } from './errors'
import { getMessage, readableMailbox } from './service'

/**
 * Mail drafts (wish: "Entwürfe speichern"): a mail being written, kept in the mailbox it will go
 * out from. Whoever reads the mailbox reads, changes and deletes its drafts; for everyone else a
 * draft does not exist. A write names the version it was made from: when the draft was saved
 * elsewhere since (a second tab, a colleague) it is refused (`conflict`), never overwritten.
 *
 * Nothing here sends. Sending a draft is ./draft-send.ts, reached only by a person's click or the
 * tool; the background work that prepares replies imports this file and never that one.
 */

export const DRAFT_PAGE = 100
export const MAX_RECIPIENT_FIELD_CHARS = 20_000

export type DraftUpload = { filename: string; contentType: string; bytes: Uint8Array }

/** The fields as typed: half an address is fine until the mail is sent. */
export type DraftFields = { to: string; cc: string; bcc: string; subject: string; body: string }

export type DraftView = DraftRow & { attachments: DraftAttachmentRow[] }

export const DRAFT_CHANGED = 'This draft was changed or is being sent somewhere else (another tab, or a colleague). Nothing was overwritten.'
const NO_DRAFT = 'No such draft. It may have been sent or deleted.'

const now = (deps: InboxDeps) => deps.now?.() ?? new Date()
const newId = (deps: InboxDeps) => deps.newId?.() ?? crypto.randomUUID()

/** The draft, if this person reads its mailbox; otherwise "not found". */
export async function readableDraft(deps: InboxDeps, userId: string, draftId: string): Promise<DraftRow> {
  const draft = await deps.drafts.get(draftId)
  if (!draft) throw new InboxError('not_found', NO_DRAFT)
  try {
    await readableMailbox(deps, userId, draft.mailboxId)
  } catch (err) {
    if (err instanceof InboxError && err.code === 'not_found') throw new InboxError('not_found', NO_DRAFT)
    throw err
  }
  return draft
}

const withAttachments = async (deps: InboxDeps, draft: DraftRow): Promise<DraftView> => ({
  ...draft,
  attachments: await deps.drafts.attachments(draft.id),
})

export async function getDraft(deps: InboxDeps, userId: string, draftId: string): Promise<DraftView> {
  return withAttachments(deps, await readableDraft(deps, userId, draftId))
}

/** A mailbox's drafts, last changed first. */
export async function listDrafts(deps: InboxDeps, userId: string, mailboxId: string): Promise<Array<DraftRow & { hasAttachments: boolean }>> {
  const box = await readableMailbox(deps, userId, mailboxId)
  return deps.drafts.list(box.id, DRAFT_PAGE)
}

export async function draftCount(deps: InboxDeps, userId: string, mailboxId: string): Promise<number> {
  const box = await readableMailbox(deps, userId, mailboxId)
  return deps.drafts.count(box.id)
}

function cleanFields(fields: Partial<DraftFields>): Partial<DraftFields> {
  const out: Partial<DraftFields> = {}
  for (const key of ['to', 'cc', 'bcc'] as const) {
    const v = fields[key]
    if (v === undefined) continue
    if (v.length > MAX_RECIPIENT_FIELD_CHARS) throw new InboxError('invalid', 'That is too many recipients for one mail.')
    out[key] = v
  }
  if (fields.subject !== undefined) {
    if (fields.subject.length > MAX_SUBJECT_CHARS) throw new InboxError('invalid', `Keep the subject under ${MAX_SUBJECT_CHARS} characters.`)
    out.subject = fields.subject.replace(/[\r\n]+/g, ' ')
  }
  if (fields.body !== undefined) {
    const body = fields.body.replace(/\r\n?/g, '\n')
    if (body.length > MAX_BODY_CHARS) throw new InboxError('invalid', 'The text is too long for one mail. Shorten it or send it as an attachment.')
    out.body = body
  }
  return out
}

function filesOf(deps: InboxDeps, draftId: string, uploads: DraftUpload[], from: number, at: Date): DraftFile[] {
  return uploads.map((u, i) => ({
    id: newId(deps),
    draftId,
    position: from + i,
    filename: sanitizeFilename(u.filename),
    contentType: cleanContentType(u.contentType),
    sizeBytes: u.bytes.byteLength,
    bytes: u.bytes,
    createdAt: at,
  }))
}

export type CreateDraftInput = {
  mailboxId: string
  mode: ComposeMode
  parentId: string | null
  fields: Partial<DraftFields>
  uploads: DraftUpload[]
  /** Keep mine as a separate draft: the files it shared with the draft it started from. */
  copyAttachments?: { draftId: string; ids: string[] }
}

export async function createDraft(deps: InboxDeps, userId: string, input: CreateDraftInput): Promise<DraftView> {
  const box = await readableMailbox(deps, userId, input.mailboxId)
  if ((input.mode === 'new') !== (input.parentId === null)) {
    throw new InboxError('invalid', 'Pick the mail to reply to or forward first.')
  }
  if (input.parentId !== null) {
    const parent = await getMessage(deps, userId, input.parentId)
    if (parent.mailboxId !== box.id) throw new InboxError('not_found', 'No such mail.')
  }
  const uploads = [...input.uploads]
  if (input.copyAttachments && input.copyAttachments.ids.length > 0) {
    const source = await readableDraft(deps, userId, input.copyAttachments.draftId)
    const wanted = new Set(input.copyAttachments.ids)
    uploads.unshift(...(await deps.drafts.files(source.id)).filter((f) => wanted.has(f.id)))
  }
  checkAttachments(uploads.map((u) => u.bytes.byteLength))
  const at = now(deps)
  const row: DraftRow = {
    id: newId(deps),
    mailboxId: box.id,
    mode: input.mode,
    parentId: input.parentId,
    to: '',
    cc: '',
    bcc: '',
    subject: '',
    body: '',
    ...cleanFields(input.fields),
    origin: 'person',
    suggested: false,
    version: 1,
    sendingAt: null,
    createdBy: userId,
    updatedBy: userId,
    createdAt: at,
    updatedAt: at,
  }
  await deps.drafts.insert(row, filesOf(deps, row.id, uploads, 0, at))
  return withAttachments(deps, row)
}

export type UpdateDraftInput = {
  draftId: string
  /** The version this change was made from (email.draft_read, or the last save). */
  version: number
  /** The From mailbox (new mail only: a reply goes out from the mailbox its mail is in). */
  mailboxId?: string
  fields: Partial<DraftFields>
  uploads: DraftUpload[]
  removeAttachmentIds: string[]
}

export async function updateDraft(deps: InboxDeps, userId: string, input: UpdateDraftInput): Promise<DraftView> {
  const draft = await readableDraft(deps, userId, input.draftId)
  if (draft.version !== input.version) throw new InboxError('conflict', DRAFT_CHANGED)
  let mailboxId = draft.mailboxId
  if (input.mailboxId !== undefined && input.mailboxId !== draft.mailboxId) {
    if (draft.mode !== 'new') throw new InboxError('invalid', 'A reply or forward goes out from the mailbox its mail is in.')
    mailboxId = (await readableMailbox(deps, userId, input.mailboxId)).id
  }
  const removed = new Set(input.removeAttachmentIds)
  const kept = await deps.drafts.attachments(draft.id)
  const staying = kept.filter((a) => !removed.has(a.id))
  if (input.uploads.length > 0) {
    checkAttachments([...staying.map((a) => a.sizeBytes), ...input.uploads.map((u) => u.bytes.byteLength)])
  }
  const at = now(deps)
  const next = Math.max(-1, ...kept.map((a) => a.position)) + 1
  const row = await deps.drafts.update(
    draft.id,
    input.version,
    { ...cleanFields(input.fields), mailboxId, updatedBy: userId, updatedAt: at },
    { add: filesOf(deps, draft.id, input.uploads, next, at), remove: [...removed] },
  )
  if (!row) throw new InboxError('conflict', DRAFT_CHANGED)
  return withAttachments(deps, row)
}

export async function deleteDraft(deps: InboxDeps, userId: string, input: { draftId: string; version: number }): Promise<void> {
  const draft = await readableDraft(deps, userId, input.draftId)
  if (!(await deps.drafts.delete(draft.id, input.version))) throw new InboxError('conflict', DRAFT_CHANGED)
}

/**
 * An AI reply suggestion (wish 2026-12-18) lives on its mail, not in Drafts, until a person takes it
 * up. "Use" makes it a normal draft (in Drafts, opened to work on); any save does the same. A draft
 * that is already a normal draft is returned as it is.
 */
export async function useSuggestion(deps: InboxDeps, userId: string, input: { draftId: string; version: number }): Promise<DraftView> {
  const draft = await readableDraft(deps, userId, input.draftId)
  if (!draft.suggested) return withAttachments(deps, draft)
  const row = await deps.drafts.adopt(draft.id, input.version, userId, now(deps))
  if (!row) throw new InboxError('conflict', DRAFT_CHANGED)
  return withAttachments(deps, row)
}

/** "Dismiss": the suggestion goes for good. Only an untouched suggestion; a draft is deleted as a draft. */
export async function dismissSuggestion(deps: InboxDeps, userId: string, input: { draftId: string; version: number }): Promise<void> {
  const draft = await readableDraft(deps, userId, input.draftId)
  if (!draft.suggested) throw new InboxError('invalid', 'This reply is already a draft. Delete it as a draft (email.draft_delete).')
  if (!(await deps.drafts.delete(draft.id, input.version))) throw new InboxError('conflict', DRAFT_CHANGED)
}
