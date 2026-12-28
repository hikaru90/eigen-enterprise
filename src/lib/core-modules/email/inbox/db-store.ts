import type { AddressRow, AttachmentRow, FolderCount, InboxStore, LabelRow, MailboxRow, MailMeta, MailPerson, MessageRow, MessageSummary } from './store'
import type { Folder, LabelColor } from './types'
import { and, asc, desc, eq, exists, getTableColumns, gt, ilike, inArray, isNull, notInArray, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { AppDatabase } from '$lib/server/db/context'
import { mailDomains } from '$lib/server/db/email.schema'
import { rowsFromDbExecute } from '$lib/server/db/execute-rows'
import { inboxAttachments, inboxLabels, inboxMessageLabels, inboxMessages, mailboxAddresses, mailboxCatchAlls, mailboxes, mailboxSignatures, mailboxTrustedSenders } from '$lib/server/db/inbox.schema'
import { LIVE_CHANNEL } from '$lib/server/live/hub'
import { moduleLiveTopic } from '../../../../../contracts/sdk/official/live'
import { HIDDEN_FROM_VIEWS, INBOX_NOTIFY_CHANNEL } from './store'
import { LABEL_COLORS, VERDICTS } from './types'

/** InboxStore over Postgres (company-level tables, migrations 0129 + 0131). */

const person = z.object({ name: z.string().nullable(), address: z.string().min(1) }).strict()
const people = z.array(person)
const verdict = z.enum(VERDICTS)
const verdicts = z.object({ spam: verdict, virus: verdict, spf: verdict, dkim: verdict, dmarc: verdict }).strict().nullable()

/** Malformed jsonb fails loud: only the service and the ingest write these columns. */
function parsed<T>(schema: z.ZodType<T>, value: unknown, what: string, id: string): T {
  const r = schema.safeParse(value)
  if (!r.success) throw new Error(`inbox message ${id} has malformed ${what}: ${r.error.issues[0]?.message}`)
  return r.data
}

type SummaryRecord = Omit<typeof inboxMessages.$inferSelect, 'textBody' | 'htmlBody'>

function toLabel(r: typeof inboxLabels.$inferSelect): LabelRow {
  if (!(LABEL_COLORS as readonly string[]).includes(r.color)) throw new Error(`inbox label ${r.id} has an unknown colour: ${r.color}`)
  return { ...r, color: r.color as LabelColor }
}

function toSummary(r: SummaryRecord): MessageSummary {
  return {
    ...r,
    from: parsed<MailPerson>(person, r.from, 'from', r.id),
    to: parsed<MailPerson[]>(people, r.to, 'to', r.id),
    cc: parsed<MailPerson[]>(people, r.cc, 'cc', r.id),
    bcc: parsed<MailPerson[]>(people, r.bcc, 'bcc', r.id),
    verdicts: parsed(verdicts, r.verdicts, 'verdicts', r.id),
  }
}

const toAddress = (r: typeof mailboxAddresses.$inferSelect): AddressRow => ({
  address: r.address,
  mailboxId: r.mailboxId,
  domainId: r.domainId,
  primary: r.isPrimary,
  createdBy: r.createdBy,
  createdAt: r.createdAt,
})

const addressValues = (a: AddressRow) => ({
  address: a.address,
  mailboxId: a.mailboxId,
  domainId: a.domainId,
  isPrimary: a.primary,
  createdBy: a.createdBy,
  createdAt: a.createdAt,
})

const { textBody: _t, htmlBody: _h, ...summaryColumns } = getTableColumns(inboxMessages)

/** A literal ILIKE pattern: the reader's \\, % and _ are characters, not wildcards. */
export function containsPattern(search: string): string {
  return `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
}

function toMessage(r: typeof inboxMessages.$inferSelect): MessageRow {
  return { ...toSummary(r), textBody: r.textBody, htmlBody: r.htmlBody }
}

type Tx = Parameters<Parameters<AppDatabase['transaction']>[0]>[0]

/** Open inboxes of this mailbox read again (./hub.ts). Inside the transaction: delivered on commit, never for a change rolled back. */
async function mailboxChanged(tx: Tx, mailboxId: string): Promise<void> {
  await tx.execute(sql`select pg_notify(${INBOX_NOTIFY_CHANNEL}, ${mailboxId})`)
}

/**
 * What is unread in the mailbox may have changed: the same, and on every page the sidebar's Email number
 * is read again ($lib/live). Told to the mailbox's one reader; a group's mailbox tells everyone (groups
 * are no table), and each tab counts only what its person reads.
 */
async function unreadChanged(tx: Tx, mailboxId: string): Promise<void> {
  await mailboxChanged(tx, mailboxId)
  await tx.execute(
    sql`select pg_notify(${LIVE_CHANNEL}, json_build_object('to', ${mailboxes.ownerUserId}, 'topic', ${moduleLiveTopic('email')}::text)::text) from ${mailboxes} where ${mailboxes.id} = ${mailboxId}`,
  )
}

export function dbInboxStore(db: AppDatabase): InboxStore {
  return {
    async insertMailbox(mailbox: MailboxRow, primary: AddressRow) {
      await db.transaction(async (tx) => {
        await tx.insert(mailboxes).values(mailbox)
        await tx.insert(mailboxAddresses).values(addressValues(primary))
      })
    },
    async getMailbox(id) {
      const [r] = await db.select().from(mailboxes).where(eq(mailboxes.id, id)).limit(1)
      return r ?? null
    },
    async listMailboxes() {
      return db.select().from(mailboxes).orderBy(asc(mailboxes.createdAt), asc(mailboxes.id))
    },
    async updateMailbox(id, patch) {
      const out = await db.update(mailboxes).set(patch).where(eq(mailboxes.id, id)).returning({ id: mailboxes.id })
      if (out.length === 0) throw new Error(`mailbox ${id} not found`)
    },
    async personalMailboxOf(userId) {
      const [r] = await db
        .select()
        .from(mailboxes)
        .where(and(eq(mailboxes.kind, 'personal'), eq(mailboxes.ownerUserId, userId)))
        .limit(1)
      return r ?? null
    },
    async getAddress(address) {
      const [r] = await db.select().from(mailboxAddresses).where(eq(mailboxAddresses.address, address)).limit(1)
      return r ? toAddress(r) : null
    },
    async listAddresses() {
      const rows = await db
        .select()
        .from(mailboxAddresses)
        .orderBy(asc(mailboxAddresses.mailboxId), desc(mailboxAddresses.isPrimary), asc(mailboxAddresses.address))
      return rows.map(toAddress)
    },
    async insertAddress(row) {
      await db.insert(mailboxAddresses).values(addressValues(row))
    },
    async deleteAlias(address) {
      await db.delete(mailboxAddresses).where(and(eq(mailboxAddresses.address, address), eq(mailboxAddresses.isPrimary, false)))
    },
    async replacePrimary(mailboxId, next) {
      if (!next.primary || next.mailboxId !== mailboxId) throw new Error('next must be a primary of this mailbox')
      await db.transaction(async (tx) => {
        await tx.delete(mailboxAddresses).where(and(eq(mailboxAddresses.mailboxId, mailboxId), eq(mailboxAddresses.isPrimary, true)))
        await tx.delete(mailboxAddresses).where(and(eq(mailboxAddresses.mailboxId, mailboxId), eq(mailboxAddresses.address, next.address)))
        await tx.insert(mailboxAddresses).values(addressValues(next))
      })
    },
    async deleteMailbox(id) {
      await db.delete(mailboxes).where(eq(mailboxes.id, id))
    },
    async listSignatures(userId) {
      return db.select().from(mailboxSignatures).where(eq(mailboxSignatures.userId, userId))
    },
    async setSignature(row) {
      await db
        .insert(mailboxSignatures)
        .values(row)
        .onConflictDoUpdate({
          target: [mailboxSignatures.mailboxId, mailboxSignatures.userId],
          set: { text: row.text, updatedAt: row.updatedAt },
        })
    },
    async clearSignature(mailboxId, userId) {
      await db.delete(mailboxSignatures).where(and(eq(mailboxSignatures.mailboxId, mailboxId), eq(mailboxSignatures.userId, userId)))
    },
    async insertMessage(row: MessageRow) {
      await db.insert(inboxMessages).values(row)
    },
    async insertReceived(row, attachments: AttachmentRow[]) {
      return db.transaction(async (tx) => {
        const inserted = await tx
          .insert(inboxMessages)
          .values(row)
          .onConflictDoNothing({
            target: [inboxMessages.mailboxId, inboxMessages.sesMessageId],
            where: sql`${inboxMessages.sesMessageId} IS NOT NULL`,
          })
          .returning({ id: inboxMessages.id })
        if (inserted.length === 0) return { stored: false }
        if (attachments.length > 0) await tx.insert(inboxAttachments).values(attachments)
        await unreadChanged(tx, row.mailboxId)
        return { stored: true }
      })
    },
    async listAttachments(messageId) {
      return db.select().from(inboxAttachments).where(eq(inboxAttachments.messageId, messageId)).orderBy(asc(inboxAttachments.partIndex))
    },
    async threadOf(mailboxId, messageIds) {
      if (messageIds.length === 0) return null
      const [r] = await db
        .select({ threadId: inboxMessages.threadId })
        .from(inboxMessages)
        .where(and(eq(inboxMessages.mailboxId, mailboxId), inArray(inboxMessages.messageId, messageIds)))
        .orderBy(asc(inboxMessages.receivedAt), asc(inboxMessages.id))
        .limit(1)
      return r?.threadId ?? null
    },
    async mailboxesFor(addresses) {
      if (addresses.length === 0) return []
      const rows = await db
        .select({ address: mailboxAddresses.address, mailbox: mailboxes })
        .from(mailboxAddresses)
        .innerJoin(mailboxes, eq(mailboxes.id, mailboxAddresses.mailboxId))
        .where(inArray(mailboxAddresses.address, addresses))
      const byAddress = new Map(rows.map((r) => [r.address, r.mailbox]))
      return addresses.flatMap((address) => {
        const mailbox = byAddress.get(address)
        return mailbox ? [{ address, mailbox }] : []
      })
    },
    async getMessage(id) {
      const [r] = await db.select().from(inboxMessages).where(eq(inboxMessages.id, id)).limit(1)
      return r ? toMessage(r) : null
    },
    async listMessages(mailboxId, query, limit) {
      const pattern = query.search === undefined ? null : containsPattern(query.search)
      const matches = pattern
        ? or(
            ilike(inboxMessages.subject, pattern),
            ilike(sql<string>`coalesce(${inboxMessages.from}->>'name', '')`, pattern),
            ilike(sql<string>`${inboxMessages.from}->>'address'`, pattern),
            ilike(inboxMessages.snippet, pattern),
          )
        : undefined
      const withAttachments = exists(db.select({ one: sql`1` }).from(inboxAttachments).where(eq(inboxAttachments.messageId, inboxMessages.id)))
      const rows = await db
        .select({
          ...summaryColumns,
          hasAttachments: sql<boolean>`${withAttachments}`,
          labelIds: sql<string[]>`coalesce((select array_agg(${inboxMessageLabels.labelId}::text order by ${inboxMessageLabels.labelId}) from ${inboxMessageLabels} where ${inboxMessageLabels.messageId} = ${inboxMessages.id}), '{}')`,
        })
        .from(inboxMessages)
        .where(
          and(
            eq(inboxMessages.mailboxId, mailboxId),
            query.folder === null ? notInArray(inboxMessages.folder, [...HIDDEN_FROM_VIEWS]) : eq(inboxMessages.folder, query.folder),
            matches,
            query.starred ? eq(inboxMessages.starred, true) : undefined,
            query.labelId === undefined
              ? undefined
              : exists(
                  db
                    .select({ one: sql`1` })
                    .from(inboxMessageLabels)
                    .where(and(eq(inboxMessageLabels.messageId, inboxMessages.id), eq(inboxMessageLabels.labelId, query.labelId))),
                ),
            query.filter === 'unread' ? isNull(inboxMessages.readAt) : undefined,
            query.filter === 'attachments' ? withAttachments : undefined,
          ),
        )
        .orderBy(
          ...(query.sort === 'oldest'
            ? [asc(inboxMessages.receivedAt), asc(inboxMessages.id)]
            : [desc(inboxMessages.receivedAt), desc(inboxMessages.id)]),
        )
        .limit(limit)
      return rows.map(({ hasAttachments, labelIds, ...r }) => ({ ...toSummary(r), hasAttachments: Boolean(hasAttachments), labelIds }))
    },
    async folderCounts(mailboxId) {
      const rows = await db
        .select({
          folder: inboxMessages.folder,
          total: sql<number>`count(*)::int`,
          unread: sql<number>`(count(*) filter (where ${inboxMessages.readAt} is null))::int`,
        })
        .from(inboxMessages)
        .where(eq(inboxMessages.mailboxId, mailboxId))
        .groupBy(inboxMessages.folder)
      return new Map<Folder, FolderCount>(rows.map((r) => [r.folder, { total: Number(r.total), unread: Number(r.unread) }]))
    },
    async threadMessages(mailboxId, threadId) {
      const rows = await db
        .select()
        .from(inboxMessages)
        .where(and(eq(inboxMessages.mailboxId, mailboxId), eq(inboxMessages.threadId, threadId)))
        .orderBy(asc(inboxMessages.receivedAt), asc(inboxMessages.id))
      return rows.map(toMessage)
    },
    async updateMessage(id, patch) {
      await db.transaction(async (tx) => {
        const out = await tx.update(inboxMessages).set(patch).where(eq(inboxMessages.id, id)).returning({ mailboxId: inboxMessages.mailboxId })
        if (out.length === 0) throw new Error(`inbox message ${id} not found`)
        const changed = patch.readAt !== undefined || patch.folder !== undefined ? unreadChanged : mailboxChanged
        await changed(tx, out[0]!.mailboxId)
      })
    },
    async deleteMessage(id) {
      await db.transaction(async (tx) => {
        const out = await tx.delete(inboxMessages).where(eq(inboxMessages.id, id)).returning({ mailboxId: inboxMessages.mailboxId })
        if (out.length === 0) throw new Error(`inbox message ${id} not found`)
        await unreadChanged(tx, out[0]!.mailboxId)
      })
    },
    async sortToSpam(id) {
      return db.transaction(async (tx) => {
        const out = await tx
          .update(inboxMessages)
          .set({ folder: 'spam' })
          .where(and(eq(inboxMessages.id, id), eq(inboxMessages.folder, 'inbox')))
          .returning({ mailboxId: inboxMessages.mailboxId })
        if (out.length === 0) return false
        await unreadChanged(tx, out[0]!.mailboxId)
        return true
      })
    },
    async trustSender(row) {
      await db.insert(mailboxTrustedSenders).values(row).onConflictDoNothing()
    },
    async distrustSender(mailboxId, address) {
      await db.delete(mailboxTrustedSenders).where(and(eq(mailboxTrustedSenders.mailboxId, mailboxId), eq(mailboxTrustedSenders.address, address)))
    },
    async isTrustedSender(mailboxId, address) {
      const rows = await db
        .select({ address: mailboxTrustedSenders.address })
        .from(mailboxTrustedSenders)
        .where(and(eq(mailboxTrustedSenders.mailboxId, mailboxId), eq(mailboxTrustedSenders.address, address)))
        .limit(1)
      return rows.length > 0
    },
    async getAttachment(id) {
      const [r] = await db.select().from(inboxAttachments).where(eq(inboxAttachments.id, id)).limit(1)
      return r ?? null
    },
    async listLabels(mailboxId) {
      const rows = await db
        .select()
        .from(inboxLabels)
        .where(eq(inboxLabels.mailboxId, mailboxId))
        .orderBy(sql`lower(${inboxLabels.name})`)
      return rows.map(toLabel)
    },
    async getLabel(id) {
      const [r] = await db.select().from(inboxLabels).where(eq(inboxLabels.id, id)).limit(1)
      return r ? toLabel(r) : null
    },
    async insertLabel(row) {
      await db.insert(inboxLabels).values(row)
    },
    async deleteLabel(id) {
      await db.transaction(async (tx) => {
        const out = await tx.delete(inboxLabels).where(eq(inboxLabels.id, id)).returning({ mailboxId: inboxLabels.mailboxId })
        if (out.length > 0) await mailboxChanged(tx, out[0]!.mailboxId)
      })
    },
    async messageLabelIds(messageId) {
      const rows = await db
        .select({ labelId: inboxMessageLabels.labelId })
        .from(inboxMessageLabels)
        .where(eq(inboxMessageLabels.messageId, messageId))
        .orderBy(sql`${inboxMessageLabels.labelId}::text`)
      return rows.map((r) => r.labelId)
    },
    async setMessageLabel(messageId, labelId, on) {
      await db.transaction(async (tx) => {
        if (on) await tx.insert(inboxMessageLabels).values({ messageId, labelId }).onConflictDoNothing()
        else await tx.delete(inboxMessageLabels).where(and(eq(inboxMessageLabels.messageId, messageId), eq(inboxMessageLabels.labelId, labelId)))
        const [m] = await tx.select({ mailboxId: inboxMessages.mailboxId }).from(inboxMessages).where(eq(inboxMessages.id, messageId))
        if (!m) throw new Error(`inbox message ${messageId} not found`)
        await mailboxChanged(tx, m.mailboxId)
      })
    },
    async listCatchAlls() {
      const rows = await db
        .select({ ...getTableColumns(mailboxCatchAlls), domain: mailDomains.name })
        .from(mailboxCatchAlls)
        .innerJoin(mailDomains, eq(mailDomains.id, mailboxCatchAlls.domainId))
        .orderBy(asc(mailDomains.name))
      return rows.map((r) => ({ ...r, domain: r.domain.toLowerCase() }))
    },
    async setCatchAll(row) {
      const values = { domainId: row.domainId, mailboxId: row.mailboxId, createdBy: row.createdBy, createdAt: row.createdAt }
      await db
        .insert(mailboxCatchAlls)
        .values(values)
        .onConflictDoUpdate({ target: mailboxCatchAlls.domainId, set: { mailboxId: values.mailboxId, createdBy: values.createdBy, createdAt: values.createdAt } })
    },
    async clearCatchAll(domainId) {
      await db.delete(mailboxCatchAlls).where(eq(mailboxCatchAlls.domainId, domainId))
    },
    async stats() {
      const result = await db.execute(sql`
        select ${inboxMessages.mailboxId} as mailbox_id,
               count(*)::int as messages,
               count(*) filter (where ${inboxMessages.readAt} is null)::int as unread,
               coalesce(sum(${inboxMessages.sizeBytes}), 0)::bigint as size_bytes
        from ${inboxMessages}
        group by ${inboxMessages.mailboxId}`)
      const rows = rowsFromDbExecute<{ mailbox_id: string; messages: number; unread: number; size_bytes: string | number }>(result)
      return new Map(rows.map((r) => [r.mailbox_id, { messages: r.messages, unread: r.unread, sizeBytes: Number(r.size_bytes) }]))
    },
    async scanMailMeta(mailboxId, afterId, limit): Promise<MailMeta[]> {
      const rows = await db
        .select({
          id: inboxMessages.id,
          mailboxId: inboxMessages.mailboxId,
          folder: inboxMessages.folder,
          messageId: inboxMessages.messageId,
          from: inboxMessages.from,
          to: inboxMessages.to,
          cc: inboxMessages.cc,
          receivedAt: inboxMessages.receivedAt,
        })
        .from(inboxMessages)
        .where(and(eq(inboxMessages.mailboxId, mailboxId), afterId === null ? undefined : gt(inboxMessages.id, afterId)))
        .orderBy(asc(inboxMessages.id))
        .limit(limit)
      return rows.map((r) => ({
        ...r,
        from: parsed<MailPerson>(person, r.from, 'from', r.id),
        to: parsed<MailPerson[]>(people, r.to, 'to', r.id),
        cc: parsed<MailPerson[]>(people, r.cc, 'cc', r.id),
      }))
    },
  }
}
