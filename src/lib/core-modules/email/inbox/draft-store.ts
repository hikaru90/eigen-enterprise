import type { ComposeMode } from './types'
import { and, asc, desc, eq, exists, getTableColumns, inArray, isNull, lt, or, sql } from 'drizzle-orm'
import type { AppDatabase } from '$lib/server/db/context'
import { inboxDraftAttachments, inboxDrafts } from '$lib/server/db/inbox.schema'
import { INBOX_NOTIFY_CHANNEL } from './store'

/**
 * Persistence of mail drafts (migration 0250). Who may read or write one is decided in ./drafts.ts
 * (the mailbox's readers), never here. Every change notifies INBOX_NOTIFY_CHANNEL with the mailbox
 * id, like mail does, so other open tabs follow.
 */

export type DraftOrigin = 'person' | 'ai'

export type DraftRow = {
  id: string
  mailboxId: string
  mode: ComposeMode
  /** The mail replied to or forwarded; null exactly for new mail. */
  parentId: string | null
  /** The recipient fields as typed. */
  to: string
  cc: string
  bcc: string
  subject: string
  body: string
  origin: DraftOrigin
  /** An AI reply nobody took up yet: on its mail only, not in Drafts (0294). */
  suggested: boolean
  /** Counts the saves; a write names the version it was made from. */
  version: number
  sendingAt: Date | null
  /** Null = the AI prepared it. */
  createdBy: string | null
  updatedBy: string | null
  createdAt: Date
  updatedAt: Date
}

export type DraftAttachmentRow = {
  id: string
  draftId: string
  position: number
  filename: string
  contentType: string
  sizeBytes: number
  createdAt: Date
}
export type DraftFile = DraftAttachmentRow & { bytes: Uint8Array }

export type DraftPatch = Partial<Pick<DraftRow, 'mailboxId' | 'to' | 'cc' | 'bcc' | 'subject' | 'body'>> & {
  updatedBy: string
  updatedAt: Date
}

/** A send that never came back (the process died) frees its draft after this long. */
export const SENDING_STALE_MS = 10 * 60 * 1000

export type DraftStore = {
  insert(row: DraftRow, files: DraftFile[]): Promise<void>
  get(id: string): Promise<DraftRow | null>
  /** A mailbox's drafts, last changed first; never the untouched suggestions. */
  list(mailboxId: string, limit: number): Promise<Array<DraftRow & { hasAttachments: boolean }>>
  /** Never the untouched suggestions. */
  count(mailboxId: string): Promise<number>
  /** The drafts that answer or forward these mails. */
  forParents(messageIds: string[]): Promise<DraftRow[]>
  /** Metadata only, by position. */
  attachments(draftId: string): Promise<DraftAttachmentRow[]>
  /** With the bytes, by position. */
  files(draftId: string): Promise<DraftFile[]>
  /**
   * In one transaction, only when the draft is still at `version` and not being sent: the patch, the
   * files added and removed, version + 1. A person's save: a suggestion becomes a normal draft.
   * Null when it is not (changed, being sent, or gone).
   */
  update(id: string, version: number, patch: DraftPatch, files: { add: DraftFile[]; remove: string[] }): Promise<DraftRow | null>
  /** Takes the draft for one send, only at `version` and when no other send holds it. */
  claimSending(id: string, version: number, at: Date): Promise<boolean>
  /** A failed send gives the draft back. */
  releaseSending(id: string): Promise<void>
  /** Only at `version` and while nobody sends it; false otherwise. */
  delete(id: string, version: number): Promise<boolean>
  /** The sent draft goes, whatever its state. */
  deleteSent(id: string): Promise<void>
  /** A suggestion becomes a normal draft (in Drafts), only at `version`; the row, or null. */
  adopt(id: string, version: number, by: string, at: Date): Promise<DraftRow | null>
  /** The untouched suggestions answering these mails go (their mail left the inbox). */
  dropSuggestions(messageIds: string[]): Promise<void>
}

const { bytes: _bytes, ...attachmentColumns } = getTableColumns(inboxDraftAttachments)

const notify = (mailboxId: string) => sql`select pg_notify(${INBOX_NOTIFY_CHANNEL}, ${mailboxId})`

const notSending = (now: Date) =>
  or(isNull(inboxDrafts.sendingAt), lt(inboxDrafts.sendingAt, new Date(now.getTime() - SENDING_STALE_MS)))

export function dbDraftStore(db: AppDatabase): DraftStore {
  return {
    async insert(row, files) {
      await db.transaction(async (tx) => {
        await tx.insert(inboxDrafts).values(row)
        if (files.length > 0) await tx.insert(inboxDraftAttachments).values(files)
        await tx.execute(notify(row.mailboxId))
      })
    },
    async get(id) {
      const [r] = await db.select().from(inboxDrafts).where(eq(inboxDrafts.id, id)).limit(1)
      return r ?? null
    },
    async list(mailboxId, limit) {
      const withFiles = exists(db.select({ one: sql`1` }).from(inboxDraftAttachments).where(eq(inboxDraftAttachments.draftId, inboxDrafts.id)))
      const rows = await db
        .select({
          draft: inboxDrafts,
          hasAttachments: sql<boolean>`${withFiles}`,
        })
        .from(inboxDrafts)
        .where(and(eq(inboxDrafts.mailboxId, mailboxId), eq(inboxDrafts.suggested, false)))
        .orderBy(desc(inboxDrafts.updatedAt), desc(inboxDrafts.id))
        .limit(limit)
      return rows.map((r) => ({ ...r.draft, hasAttachments: Boolean(r.hasAttachments) }))
    },
    async count(mailboxId) {
      return db.$count(inboxDrafts, and(eq(inboxDrafts.mailboxId, mailboxId), eq(inboxDrafts.suggested, false)))
    },
    async forParents(messageIds) {
      if (messageIds.length === 0) return []
      return db.select().from(inboxDrafts).where(inArray(inboxDrafts.parentId, messageIds)).orderBy(asc(inboxDrafts.createdAt))
    },
    async attachments(draftId) {
      return db
        .select(attachmentColumns)
        .from(inboxDraftAttachments)
        .where(eq(inboxDraftAttachments.draftId, draftId))
        .orderBy(asc(inboxDraftAttachments.position))
    },
    async files(draftId) {
      return db.select().from(inboxDraftAttachments).where(eq(inboxDraftAttachments.draftId, draftId)).orderBy(asc(inboxDraftAttachments.position))
    },
    async update(id, version, patch, files) {
      return db.transaction(async (tx) => {
        const [before] = await tx.select().from(inboxDrafts).where(eq(inboxDrafts.id, id)).for('update')
        if (!before) return null
        const [row] = await tx
          .update(inboxDrafts)
          .set({ ...patch, suggested: false, version: version + 1, sendingAt: null })
          .where(and(eq(inboxDrafts.id, id), eq(inboxDrafts.version, version), notSending(patch.updatedAt)))
          .returning()
        if (!row) return null
        if (files.remove.length > 0) {
          await tx
            .delete(inboxDraftAttachments)
            .where(and(eq(inboxDraftAttachments.draftId, id), inArray(inboxDraftAttachments.id, files.remove)))
        }
        if (files.add.length > 0) await tx.insert(inboxDraftAttachments).values(files.add)
        await tx.execute(notify(row.mailboxId))
        if (before.mailboxId !== row.mailboxId) await tx.execute(notify(before.mailboxId))
        return row
      })
    },
    async claimSending(id, version, at) {
      const out = await db
        .update(inboxDrafts)
        .set({ sendingAt: at })
        .where(and(eq(inboxDrafts.id, id), eq(inboxDrafts.version, version), notSending(at)))
        .returning({ id: inboxDrafts.id })
      return out.length > 0
    },
    async releaseSending(id) {
      await db.update(inboxDrafts).set({ sendingAt: null }).where(eq(inboxDrafts.id, id))
    },
    async delete(id, version) {
      return db.transaction(async (tx) => {
        const [gone] = await tx
          .delete(inboxDrafts)
          .where(and(eq(inboxDrafts.id, id), eq(inboxDrafts.version, version), notSending(new Date())))
          .returning({ mailboxId: inboxDrafts.mailboxId })
        if (!gone) return false
        await tx.execute(notify(gone.mailboxId))
        return true
      })
    },
    async deleteSent(id) {
      await db.transaction(async (tx) => {
        const [gone] = await tx.delete(inboxDrafts).where(eq(inboxDrafts.id, id)).returning({ mailboxId: inboxDrafts.mailboxId })
        if (gone) await tx.execute(notify(gone.mailboxId))
      })
    },
    async adopt(id, version, by, at) {
      return db.transaction(async (tx) => {
        const [row] = await tx
          .update(inboxDrafts)
          .set({ suggested: false, version: version + 1, updatedBy: by, updatedAt: at })
          .where(and(eq(inboxDrafts.id, id), eq(inboxDrafts.version, version), notSending(at)))
          .returning()
        if (row) await tx.execute(notify(row.mailboxId))
        return row ?? null
      })
    },
    async dropSuggestions(messageIds) {
      if (messageIds.length === 0) return
      await db.transaction(async (tx) => {
        const gone = await tx
          .delete(inboxDrafts)
          .where(and(inArray(inboxDrafts.parentId, messageIds), eq(inboxDrafts.suggested, true), isNull(inboxDrafts.sendingAt)))
          .returning({ mailboxId: inboxDrafts.mailboxId })
        for (const box of new Set(gone.map((g) => g.mailboxId))) await tx.execute(notify(box))
      })
    },
  }
}
