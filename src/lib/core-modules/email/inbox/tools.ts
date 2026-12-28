import type { DraftRow } from './draft-store'
import { fact, type StoredFact } from '$lib/i18n/stored-fact'
import type { DraftUpload, DraftView } from './drafts'
import type { SendDeps } from './send'
import type { InboxDeps, MailboxView } from './service'
import type { AttachmentRow, MessageRow } from './store'
import type { ThreadPdfDeps } from './thread-pdf'
import type { TriageView } from './triage-store'
import { z } from 'zod'
import type { ToolContext, ToolDescriptor } from '$lib/kernel/types'
import { EMAIL_MODULE_ID } from '../manifest'
import { sendDraft } from './draft-send'
import { createDraft, deleteDraft, dismissSuggestion, getDraft, listDrafts, updateDraft, useSuggestion } from './drafts'
import { livePrivacy, type PrivacyReader } from '$lib/server/privacy'
import { InboxError } from './errors'
import { RECIPIENT_LIMIT_MAX, companyRecipients, suggestRecipients, type VisibleContacts } from './recipients'
import { sendMail } from './send'
import { composeSignature, signatureText, type SignatureFields } from './signature'
import {
  addAlias,
  assignPersonalMailbox,
  createLabel,
  createSharedMailbox,
  deleteLabel,
  folderCounts,
  getThread,
  listFolder,
  listLabels,
  mailboxAdmin,
  moveMessage,
  readableMailbox,
  readableMailboxes,
  removeAlias,
  setCatchAll,
  setMailboxAi,
  setMailboxDisabled,
  setMailboxOwner,
  changeMailboxAddress,
  deleteMailbox,
  setMessageLabel,
  setRead,
  setStarred,
  updateMany,
  deleteForever,
  BULK_MAIL_MAX,
} from './service'
import { getSignature, setSignature } from './signatures'
import { needsAction, preparedReplies, todoToTask, triageOf } from './todos'
import { COMPOSE_MODES, FOLDERS, LABEL_COLORS, LIST_FILTERS, LIST_SORTS, MOVE_TARGETS } from './types'

/**
 * The inbox as kernel tools (parity with Email › Inbox and Email settings › Mailboxes):
 * every handler calls the same service function the page's form action calls,
 * as the calling principal — the inbox service's access rule decides (a
 * mailbox or mail the caller doesn't read is "not found"; administration is
 * owner/admin only). An agent principal that is no member reads no mailbox.
 */

export type InboxToolDeps = {
  inbox?: () => Promise<InboxDeps>
  send?: () => Promise<SendDeps>
  /** The SES receipt-rule sync after a mailbox change: null, or Amazon's reason. */
  syncReceiving?: () => Promise<string | null>
  /** Email › Logs › Cancel: a scheduled company mail. */
  cancelScheduled?: (id: string) => Promise<void>
  /** The caller's visible contacts with an email address (live: Contacts' `contacts.list` as the caller). */
  /** Makes a task of the caller's own (live: Memory's `memory.create_task` as the caller). */
  createTask?: (ctx: ToolContext, title: string) => Promise<{ taskId: string }>
  contacts?: (ctx: ToolContext) => VisibleContacts
  /** Privacy mode for the caller (live: $lib/server/privacy). */
  privacy?: PrivacyReader
  /** The caller's name and org-chart position, and the company name (live: org.chart as the caller + the company identity). */
  /** The browser that prints a thread (specs give their own). */
  pdf?: ThreadPdfDeps
  signatureFacts?: (ctx: ToolContext) => Promise<Omit<SignatureFields, 'email'>>
}

const ROLES = { roles: ['admin', 'member', 'agent'] }
const ADMIN_ROLES = { roles: ['admin', 'agent'] }

const id = (what: string) => z.uuid().describe(what)
const mailboxId = id('the mailbox id (email.mailbox_list)')
const messageId = id('the mail id (email.mail_list)')
const domainId = z.string().min(1).describe('a verified domain id (email.mailbox_admin domains)')
const localPart = z.string().min(1).describe('the part before the @')
const displayName = z.string().max(120).nullable().optional().describe('the name recipients see')

const empty = z.object({}).strict()
const listInput = z
  .object({
    mailboxId,
    folder: z.enum(FOLDERS).optional().describe('one folder; omit when using starred or labelId'),
    starred: z.literal(true).optional().describe('Starred: across folders but Spam and Trash'),
    labelId: z.uuid().optional().describe('one label: across folders but Spam and Trash'),
    search: z.string().optional().describe('a literal substring of subject, sender or snippet'),
    filter: z.enum(LIST_FILTERS).optional(),
    sort: z.enum(LIST_SORTS).optional(),
  })
  .strict()
const readInput = z.object({ messageId }).strict()
const mineInput = z.object({ localPart, domainId }).strict()
const assignInput = z.object({ memberId: z.string().min(1), localPart, domainId, displayName }).strict()
const sharedInput = z
  .object({
    ownerId: z.string().min(1).optional().describe('the one member who reads and answers it (members_list); or groupId'),
    groupId: z.string().min(1).optional().describe('the group whose members read it (members_group_list); or ownerId'),
    localPart,
    domainId,
    displayName,
  })
  .strict()
const setOwnerInput = z.object({ mailboxId, memberId: z.string().min(1).describe('the member who owns it from now on') }).strict()
const catchAllInput = z
  .object({
    domainId,
    mailboxId: z.uuid().nullable().describe('the mailbox receiving mail to unknown addresses on the domain; null turns the catch-all off'),
  })
  .strict()
const disabledInput = z.object({ mailboxId, disabled: z.boolean() }).strict()
const aiInput = z
  .object({
    mailboxId,
    triage: z.boolean().optional().describe('to-dos or a short summary above arrived mail'),
    replies: z.boolean().optional().describe('prepare a reply as a draft when a mail needs one (never sent by itself)'),
    spam: z.boolean().optional().describe('sort arrived spam into the Spam folder (the decision model decides; it can only sort)'),
  })
  .strict()
  .refine((i) => i.triage !== undefined || i.replies !== undefined || i.spam !== undefined, 'give triage, replies or spam')
const todoInput = z.object({ todoId: z.uuid().describe('a to-do of a mail (email.mail_read aiNotes.todos)') }).strict()
const aliasInput = z.object({ mailboxId, localPart, domainId }).strict()
const removeAliasInput = z.object({ address: z.string().min(3) }).strict()
const setAddressInput = z.object({ mailboxId, localPart, domainId }).strict()
const deleteMailboxInput = z.object({ mailboxId }).strict()
const labelCreateInput = z.object({ mailboxId, name: z.string().min(1), color: z.enum(LABEL_COLORS) }).strict()
const labelDeleteInput = z.object({ labelId: z.uuid() }).strict()
const mailLabelInput = z.object({ messageId, labelId: z.uuid(), on: z.boolean().describe('true puts it on, false takes it off') }).strict()
const moveInput = z.object({ messageId, folder: z.enum(MOVE_TARGETS).describe('archive, trash, spam, or back to the inbox') }).strict()
const markReadInput = z.object({ messageId, read: z.boolean() }).strict()
const starInput = z.object({ messageId, starred: z.boolean() }).strict()
const updateManyInput = z
  .object({
    messageIds: z.array(z.uuid()).min(1).max(BULK_MAIL_MAX).describe(`mail ids (email.mail_list), at most ${BULK_MAIL_MAX}`),
    folder: z.enum(MOVE_TARGETS).optional().describe('move each to archive, trash, spam, or back to the inbox'),
    read: z.boolean().optional().describe('mark each read (true) or unread (false)'),
    starred: z.boolean().optional().describe('star (true) or unstar (false) each'),
    label: z.object({ labelId: z.uuid(), on: z.boolean() }).strict().optional().describe('put a label on each (on: true) or take it off'),
  })
  .strict()
  .refine((i) => i.folder !== undefined || i.read !== undefined || i.starred !== undefined || i.label !== undefined, 'give folder, read, starred or label')
const signatureInput = z.object({ mailboxId: mailboxId.optional() }).strict()
const signatureGetInput = z.object({ mailboxId }).strict()
const signatureSetInput = z
  .object({ mailboxId, text: z.string().describe('plain text without the "-- " line; empty removes the signature') })
  .strict()
const threadPdfInput = z
  .object({
    messageId: id('any mail of the thread (email.mail_list)'),
    timeZone: z.string().min(1).default('UTC').describe('the time zone dates are printed in, e.g. Europe/Berlin'),
    language: z.enum(['en', 'de']).default('en').describe('the language of the labels; the mails stay as written'),
  })
  .strict()
const deleteForeverInput = z
  .object({ messageIds: z.array(z.uuid()).min(1).max(BULK_MAIL_MAX).describe(`mail ids in Trash (email.mail_list folder trash), at most ${BULK_MAIL_MAX}`) })
  .strict()
const attachment = z
  .object({
    filename: z.string().min(1),
    contentType: z.string().min(1).describe('the mime type'),
    contentBase64: z.base64().describe('the file bytes, base64'),
  })
  .strict()
const sendInput = z
  .object({
    mailboxId: id('the mailbox to send from (one you read)'),
    mode: z.enum(COMPOSE_MODES).default('new'),
    parentId: z.uuid().optional().describe('the mail replied to or forwarded (required unless mode is new)'),
    to: z.string().describe('comma-separated recipients, as typed in the To field'),
    cc: z.string().default(''),
    bcc: z.string().default(''),
    subject: z.string(),
    body: z.string().describe('plain text'),
    attachments: z.array(attachment).default([]).describe('same size limits as the compose form'),
  })
  .strict()
const draftId = id('the draft id (email.draft_list)')
const version = z.number().int().min(1).describe('the draft’s version you read: a draft changed since is refused, not overwritten')
const draftText = {
  to: z.string().optional().describe('recipients as typed, comma-separated; may be unfinished'),
  cc: z.string().optional(),
  bcc: z.string().optional(),
  subject: z.string().optional(),
  body: z.string().optional().describe('plain text'),
}
const draftListInput = z.object({ mailboxId }).strict()
const draftReadInput = z.object({ draftId }).strict()
const draftCreateInput = z
  .object({
    mailboxId: id('the mailbox it will go out from (one you read)'),
    mode: z.enum(COMPOSE_MODES).default('new'),
    parentId: z.uuid().optional().describe('the mail replied to or forwarded (required unless mode is new)'),
    ...draftText,
    attachments: z.array(attachment).default([]),
  })
  .strict()
const draftUpdateInput = z
  .object({
    draftId,
    version,
    mailboxId: z.uuid().optional().describe('send from another mailbox you read (new mail only)'),
    ...draftText,
    addAttachments: z.array(attachment).default([]),
    removeAttachmentIds: z.array(z.uuid()).default([]),
  })
  .strict()
const draftRefInput = z.object({ draftId, version }).strict()
const suggestInput = z
  .object({
    query: z.string().max(200).describe('what is typed so far: part of a name or address'),
    limit: z.number().int().min(1).max(RECIPIENT_LIMIT_MAX).optional(),
    company: z
      .boolean()
      .optional()
      .describe('true: also return `company`, every person in the company (not AI co-workers) — "send to the whole company"'),
  })
  .strict()
const cancelInput = z.object({ id: z.uuid().describe('the scheduled mail (email.log_list)') }).strict()

function mailboxOut(b: MailboxView) {
  return {
    id: b.id,
    address: b.address,
    aliases: b.aliases,
    kind: b.kind,
    ownerId: b.kind === 'shared' ? b.ownerUserId : null,
    groupId: b.groupId,
    displayName: b.displayName,
    disabled: b.disabled,
    aiTriage: b.aiTriage,
    aiReplies: b.aiReplies,
    aiSpam: b.aiSpam,
  }
}

function attachmentOut(a: AttachmentRow) {
  return { id: a.id, filename: a.filename, contentType: a.contentType, sizeBytes: a.sizeBytes, blocked: a.blocked }
}

const uploadsOf = (list: z.infer<typeof attachment>[]): DraftUpload[] =>
  list.map((a) => ({ filename: a.filename, contentType: a.contentType, bytes: new Uint8Array(Buffer.from(a.contentBase64, 'base64')) }))

const draftSummary = (d: DraftRow) => ({
  id: d.id,
  version: d.version,
  mailboxId: d.mailboxId,
  mode: d.mode,
  parentId: d.parentId,
  to: d.to,
  cc: d.cc,
  bcc: d.bcc,
  subject: d.subject,
  preparedByAi: d.origin === 'ai',
  /** An AI reply suggestion nobody took up: on its mail, not in Drafts (email.reply_suggestion_use / _dismiss). */
  suggestion: d.suggested,
  updatedAt: d.updatedAt.toISOString(),
})
const draftOut = (d: DraftView) => ({
  ...draftSummary(d),
  body: d.body,
  attachments: d.attachments.map((a) => ({ id: a.id, filename: a.filename, contentType: a.contentType, sizeBytes: a.sizeBytes })),
})

const notesOut = (t: TriageView) => ({
  needsAction: t.needsAction,
  needsReply: t.needsReply,
  summary: t.summary,
  todos: t.todos.map((x) => ({ id: x.id, text: x.text, takenBy: x.takenBy, taskId: x.taskId })),
})

function mailOut(m: MessageRow, attachments: AttachmentRow[], notes: TriageView | undefined, prepared: DraftRow | undefined) {
  return {
    id: m.id,
    mailboxId: m.mailboxId,
    folder: m.folder,
    threadId: m.threadId,
    from: m.from,
    to: m.to,
    cc: m.cc,
    bcc: m.bcc,
    subject: m.subject,
    receivedAt: m.receivedAt.toISOString(),
    read: m.readAt !== null,
    starred: m.starred,
    textBody: m.textBody,
    htmlBody: m.textBody === null ? m.htmlBody : null,
    attachments: attachments.map(attachmentOut),
    /** Written by the AI when the mail arrived; null = not read. */
    aiNotes: notes ? notesOut(notes) : null,
    /** A reply the AI prepared (email.draft_read); while a suggestion it is not in Drafts. */
    preparedReplyDraftId: prepared?.id ?? null,
    /** True while that reply is an untouched suggestion (email.reply_suggestion_use makes it a draft). */
    preparedReplyIsSuggestion: prepared?.suggested ?? false,
  }
}

async function liveInbox(): Promise<InboxDeps> {
  const { inboxDeps } = await import('./live')
  return inboxDeps()
}
async function liveSend(): Promise<SendDeps> {
  const { sendDeps } = await import('./live')
  return sendDeps()
}
async function liveSync(): Promise<string | null> {
  const { syncMailReceiving } = await import('../platform/receiving-sync')
  return syncMailReceiving()
}
async function liveCancel(logId: string): Promise<void> {
  const { emailPlatform } = await import('../platform/service')
  await emailPlatform().cancelScheduled(logId)
}

/**
 * Contacts is its own module (loaded from its release bundle), so the inbox reaches it the way any module
 * does: its registry read, as the caller, so Contacts' visibility rule decides. When the Contacts module is
 * off there is no `contacts.list` and so no contacts to suggest.
 */
function liveContacts(ctx: ToolContext): VisibleContacts {
  return async () => {
    const { appKernel } = await import('$lib/server/boot')
    const registry = (await appKernel()).registry
    if (!registry.get('contacts.list')) return []
    const out = (await registry.execute('contacts.list', {}, ctx)) as {
      contacts: { name: string; channels: { type: string; value: string }[] }[]
    }
    return out.contacts.flatMap((c) => c.channels.filter((ch) => ch.type === 'email').map((ch) => ({ name: c.name, address: ch.value })))
  }
}

/** Memory's own task tool, as the caller: the task lands in their Tasks, under that tool's rules. */
async function liveCreateTask(ctx: ToolContext, title: string): Promise<{ taskId: string }> {
  const { appKernel } = await import('$lib/server/boot')
  const out = (await (await appKernel()).registry.execute('memory.create_task', { title }, ctx)) as { task: { id: string } }
  return { taskId: out.task.id }
}

/** The caller's seat in org.chart (as the caller, so its own visibility rule applies) and the company's name. */
async function liveSignatureFacts(ctx: ToolContext): Promise<Omit<SignatureFields, 'email'>> {
  const { appKernel } = await import('$lib/server/boot')
  const { companyIdentity } = await import('$lib/server/overview/sources')
  const chart = (await (await appKernel()).registry.execute('org.chart', {}, ctx)) as {
    people: { id: string; name: string; title: string | null }[]
  }
  const me = chart.people.find((p) => p.id === ctx.principal.id)
  return { name: me?.name ?? null, title: me?.title ?? null, company: (await companyIdentity()).name }
}

/** The person the call acts as: the principal itself (a member, or an agent key that is one). */
const actor = (ctx: ToolContext) => ctx.principal.id

export function createInboxTools(opts: InboxToolDeps = {}): ToolDescriptor[] {
  const inbox = opts.inbox ?? liveInbox
  const send = opts.send ?? liveSend
  const sync = opts.syncReceiving ?? liveSync
  const cancel = opts.cancelScheduled ?? liveCancel
  const contacts = opts.contacts ?? liveContacts
  const createTask = opts.createTask ?? liveCreateTask
  const privacy = opts.privacy ?? livePrivacy
  const signatureFacts = opts.signatureFacts ?? liveSignatureFacts

  /** As the mailbox pages: a failed receipt-rule sync keeps the change and reports Amazon's reason. */
  const synced = async <T extends object>(out: T) => {
    const receivingError = await sync()
    return receivingError === null ? out : { ...out, receivingError }
  }

  const write = (
    name: string,
    summary: string,
    inputSchema: z.ZodType,
    activity: (input: never) => StoredFact,
    handler: (ctx: ToolContext, input: never) => Promise<unknown>,
    over: Partial<ToolDescriptor> = {},
  ): ToolDescriptor => ({
    name,
    module: EMAIL_MODULE_ID,
    summary,
    auditClass: 'mutate',
    approvalRisk: 'internal',
    inputSchema,
    permission: ROLES,
    activity: activity as ToolDescriptor['activity'],
    handler: async (ctx, input) => handler(ctx, inputSchema.parse(input) as never),
    ...over,
  })

  const read = (name: string, summary: string, inputSchema: z.ZodType, handler: (ctx: ToolContext, input: never) => Promise<unknown>, permission = ROLES): ToolDescriptor => ({
    name,
    module: EMAIL_MODULE_ID,
    summary,
    auditClass: 'read',
    inputSchema,
    permission,
    handler: async (ctx, input) => handler(ctx, inputSchema.parse(input) as never),
  })

  return [
    read('email.mailbox_list', 'The mailboxes you read (your personal one, shared ones of your groups), with folder counts.', empty, async (ctx) => {
      const deps = await inbox()
      const boxes = await readableMailboxes(deps, actor(ctx))
      return {
        mailboxes: await Promise.all(boxes.map(async (b) => ({ ...mailboxOut(b), folders: await folderCounts(deps, actor(ctx), b.id) }))),
      }
    }),
    read(
      'email.recipient_suggest',
      'Addresses to write to, for the compose form\'s To / Cc / Bcc: company members, the contacts you may see, and the people your mailboxes mailed with, whose name or address contains the query (best matches first). Each with name, address and source (member, contact, history). With company: true also `company`: every person in the company with name and address (whole-company send). While privacy mode is on no member is suggested, and company: true is refused.',
      suggestInput,
      async (ctx, input: z.infer<typeof suggestInput>) => {
        const deps = await inbox()
        const shown = await privacy(actor(ctx))
        const suggestions = await suggestRecipients(deps, actor(ctx), input, contacts(ctx), shown)
        return input.company ? { suggestions, company: await companyRecipients(deps, actor(ctx), shown) } : { suggestions }
      },
    ),
    read(
      'email.signature_generate',
      'Draft a mail signature for yourself from what the company knows: your name and position (org chart), the company name, and the address of the mailbox you write from (mailboxId, optional). A fixed layout; unknown parts are left out. Nothing is saved: `text` is for you to edit and save (email.signature_set), `signature` is the same under its "-- " line, ready to put under one mail.',
      signatureInput,
      async (ctx, input: z.infer<typeof signatureInput>) => {
        const email = input.mailboxId ? (await readableMailbox(await inbox(), actor(ctx), input.mailboxId)).address : null
        const fields: SignatureFields = { ...(await signatureFacts(ctx)), email }
        return { signature: composeSignature(fields), text: signatureText(fields), fields }
      },
    ),
    read(
      'email.signature_get',
      'Your saved mail signature for a mailbox you read (null = none). The compose form puts it under new mail and above the quoted text of replies and forwards; mail you send or draft with a tool carries exactly the body you give, so add it there yourself (a line "-- ", then the text).',
      signatureGetInput,
      async (ctx, input: z.infer<typeof signatureGetInput>) => ({ text: await getSignature(await inbox(), actor(ctx), input.mailboxId) }),
    ),
    read(
      'email.mailbox_admin',
      'Email settings › Mailboxes (owner/admin): every mailbox with holder (owner or group) and counts (no mail content), members with their mailbox, groups, the verified domains to create addresses on, and each domain’s catch-all.',
      empty,
      async (ctx) => mailboxAdmin(await inbox(), actor(ctx)),
      ADMIN_ROLES,
    ),
    read(
      'email.mail_list',
      'List mail in a mailbox you read: one folder, Starred, or a label; optional search, filter (unread, attachments) and sort. Up to 100, newest first. Also returns the mailbox labels.',
      listInput,
      async (ctx, input: z.infer<typeof listInput>) => {
        const deps = await inbox()
        const messages = await listFolder(deps, actor(ctx), {
          mailboxId: input.mailboxId,
          ...(input.folder ? { folder: input.folder } : {}),
          ...(input.starred ? { view: 'starred' as const } : {}),
          ...(input.labelId ? { labelId: input.labelId } : {}),
          search: input.search ?? null,
          filter: input.filter ?? null,
          sort: input.sort ?? null,
        })
        const labels = await listLabels(deps, actor(ctx), input.mailboxId)
        const notes = await triageOf(deps, messages)
        return {
          labels: labels.map((l) => ({ id: l.id, name: l.name, color: l.color })),
          messages: messages.map((m) => ({
            id: m.id,
            threadId: m.threadId,
            folder: m.folder,
            from: m.from,
            to: m.to,
            subject: m.subject,
            snippet: m.snippet,
            receivedAt: m.receivedAt.toISOString(),
            read: m.readAt !== null,
            starred: m.starred,
            labelIds: m.labelIds,
            hasAttachments: m.hasAttachments,
            needsAction: needsAction(notes.get(m.id)),
          })),
        }
      },
    ),
    read(
      'email.mail_read',
      'Read one mail and its whole thread in that mailbox (oldest first), bodies, attachment metadata and what the AI noted when a mail arrived (aiNotes: to-dos, or a summary). Does not mark it read (email.mail_mark_read does).',
      readInput,
      async (ctx, input: z.infer<typeof readInput>) => {
        const deps = await inbox()
        const thread = await getThread(deps, actor(ctx), input.messageId)
        const notes = await triageOf(deps, thread.messages)
        const prepared = await preparedReplies(deps, thread.messages)
        return {
          messageId: thread.message.id,
          messages: thread.messages.map((m) => mailOut(m, thread.attachments.get(m.id) ?? [], notes.get(m.id), prepared.get(m.id))),
        }
      },
    ),
    read(
      'email.thread_export_pdf',
      'Print a mail thread you read as a PDF, e.g. as a receipt for the books: every mail of the thread in that mailbox, oldest first, with sender, recipients, exact date and time zone, Message-ID, text and the names and sizes of its attachments, page numbers and the export date. Remote images are not loaded; quoted history an earlier mail already shows is pointed to instead of repeated. Returns { filename, mime, sizeBytes, messages, dataB64 }. Saves nothing (drive.save_file_bytes keeps it in Drive).',
      threadPdfInput,
      async (ctx, input: z.infer<typeof threadPdfInput>) => {
        const deps = await inbox()
        const thread = await getThread(deps, actor(ctx), input.messageId)
        const mailbox = await readableMailbox(deps, actor(ctx), thread.message.mailboxId)
        const { renderThreadPdf } = await import('./thread-pdf')
        const pdf = await renderThreadPdf(
          { thread, mailbox, timeZone: input.timeZone, locale: input.language, exportedAt: deps.now?.() ?? new Date() },
          opts.pdf,
        )
        return { filename: pdf.filename, mime: pdf.mime, sizeBytes: pdf.bytes.byteLength, messages: pdf.messages, dataB64: Buffer.from(pdf.bytes).toString('base64') }
      },
    ),
    read(
      'email.draft_list',
      'The drafts of a mailbox you read, last changed first (up to 100): id, version, recipients, subject, what it answers, and whether the AI prepared it.',
      draftListInput,
      async (ctx, i: z.infer<typeof draftListInput>) => ({
        drafts: (await listDrafts(await inbox(), actor(ctx), i.mailboxId)).map((d) => ({ ...draftSummary(d), hasAttachments: d.hasAttachments })),
      }),
    ),
    read('email.draft_read', 'Read one draft: its fields, text, attachments (metadata) and version.', draftReadInput, async (ctx, i: z.infer<typeof draftReadInput>) =>
      draftOut(await getDraft(await inbox(), actor(ctx), i.draftId)),
    ),

    write(
      'email.mailbox_create_mine',
      'Owner/admin: create your own personal mailbox on a verified domain.',
      mineInput,
      (i: z.infer<typeof mineInput>) => fact('activity_email_mailbox_create_mine', { localPart: i.localPart }),
      async (ctx, i: z.infer<typeof mineInput>) =>
        synced(mailboxOut(await assignPersonalMailbox(await inbox(), actor(ctx), { memberId: actor(ctx), localPart: i.localPart, domainId: i.domainId }))),
      { permission: ADMIN_ROLES },
    ),
    write(
      'email.mailbox_assign',
      'Owner/admin: give a member their personal mailbox (one per member).',
      assignInput,
      (i: z.infer<typeof assignInput>) => fact('activity_email_mailbox_assign', { memberId: i.memberId }),
      async (ctx, i: z.infer<typeof assignInput>) =>
        synced(mailboxOut(await assignPersonalMailbox(await inbox(), actor(ctx), { ...i, displayName: i.displayName ?? null }))),
      { permission: ADMIN_ROLES },
    ),
    write(
      'email.mailbox_create_shared',
      'Owner/admin: create a shared address (hello@, info@, sales@) owned by one member (ownerId) or read by one group (groupId).',
      sharedInput,
      (i: z.infer<typeof sharedInput>) => fact('activity_email_mailbox_create_shared', { localPart: i.localPart }),
      async (ctx, i: z.infer<typeof sharedInput>) =>
        synced(mailboxOut(await createSharedMailbox(await inbox(), actor(ctx), { ...i, displayName: i.displayName ?? null }))),
      { permission: ADMIN_ROLES },
    ),
    write(
      'email.mailbox_set_owner',
      'Owner/admin: give a shared mailbox one accountable owner — another member, or a group mailbox becomes one person’s (the group stops reading it).',
      setOwnerInput,
      (i: z.infer<typeof setOwnerInput>) => fact('activity_email_mailbox_set_owner', { memberId: i.memberId }),
      async (ctx, i: z.infer<typeof setOwnerInput>) => synced(mailboxOut(await setMailboxOwner(await inbox(), actor(ctx), i))),
      { permission: ADMIN_ROLES },
    ),
    write(
      'email.domain_set_catch_all',
      'Owner/admin: choose the mailbox that receives mail sent to addresses on a domain that no mailbox holds (catch-all), or turn it off with null (the default).',
      catchAllInput,
      (i: z.infer<typeof catchAllInput>) => fact(i.mailboxId ? 'activity_email_domain_set_catch_all_on' : 'activity_email_domain_set_catch_all_off'),
      async (ctx, i: z.infer<typeof catchAllInput>) => {
        await setCatchAll(await inbox(), actor(ctx), i)
        return synced({ domainId: i.domainId, mailboxId: i.mailboxId })
      },
      { permission: ADMIN_ROLES },
    ),
    write(
      'email.mailbox_set_disabled',
      'Owner/admin: disable (receives no new mail; what it holds stays readable) or enable a mailbox.',
      disabledInput,
      (i: z.infer<typeof disabledInput>) => fact(i.disabled ? 'activity_email_mailbox_set_disabled_on' : 'activity_email_mailbox_set_disabled_off'),
      async (ctx, i: z.infer<typeof disabledInput>) => synced(mailboxOut(await setMailboxDisabled(await inbox(), actor(ctx), i))),
      { permission: ADMIN_ROLES },
    ),
    write(
      'email.mailbox_set_ai',
      'Switch a mailbox’s AI help on or off (all on by default): triage = to-dos or a summary above arrived mail, replies = a suggested reply on a mail that needs one (it becomes a draft once someone uses or changes it), spam = arrived spam sorted into Spam. For a mailbox you read; the owner and admins for any.',
      aiInput,
      () => fact('activity_email_mailbox_set_ai'),
      async (ctx, i: z.infer<typeof aiInput>) => mailboxOut(await setMailboxAi(await inbox(), actor(ctx), i)),
    ),
    write(
      'email.mailbox_set_address',
      'Owner/admin: change a mailbox’s main address (e.g. fix a typo). The old main address stops receiving; an alias of the mailbox can be promoted. The mail stays.',
      setAddressInput,
      (i: z.infer<typeof setAddressInput>) => fact('activity_email_mailbox_set_address', { localPart: i.localPart }),
      async (ctx, i: z.infer<typeof setAddressInput>) => synced(mailboxOut(await changeMailboxAddress(await inbox(), actor(ctx), i))),
      { permission: ADMIN_ROLES },
    ),
    write(
      'email.mailbox_delete',
      'Owner/admin: delete a mailbox for good — its addresses stop receiving and all the mail in it is deleted.',
      deleteMailboxInput,
      () => fact('activity_email_mailbox_delete'),
      async (ctx, i: z.infer<typeof deleteMailboxInput>) => {
        const out = await deleteMailbox(await inbox(), actor(ctx), i)
        return synced({ mailboxId: i.mailboxId, ...out, deleted: true })
      },
      { permission: ADMIN_ROLES, approvalRisk: 'destructive' },
    ),
    write(
      'email.mailbox_alias_add',
      'Owner/admin: add an alias address delivering into a mailbox.',
      aliasInput,
      (i: z.infer<typeof aliasInput>) => fact('activity_email_mailbox_alias_add', { localPart: i.localPart }),
      async (ctx, i: z.infer<typeof aliasInput>) => synced(mailboxOut(await addAlias(await inbox(), actor(ctx), i))),
      { permission: ADMIN_ROLES },
    ),
    write(
      'email.mailbox_alias_remove',
      'Owner/admin: remove an alias address (never a mailbox’s main address).',
      removeAliasInput,
      (i: z.infer<typeof removeAliasInput>) => fact('activity_email_mailbox_alias_remove', { address: i.address }),
      async (ctx, i: z.infer<typeof removeAliasInput>) => {
        await removeAlias(await inbox(), actor(ctx), i)
        return synced({ address: i.address, removed: true })
      },
      { permission: ADMIN_ROLES, approvalRisk: 'destructive' },
    ),
    write(
      'email.label_create',
      'Create a label in a mailbox you read.',
      labelCreateInput,
      (i: z.infer<typeof labelCreateInput>) => fact('activity_email_label_create', { name: i.name }),
      async (ctx, i: z.infer<typeof labelCreateInput>) => {
        const l = await createLabel(await inbox(), actor(ctx), i)
        return { id: l.id, name: l.name, color: l.color }
      },
    ),
    write(
      'email.label_delete',
      'Delete a mailbox label (taken off every mail; the mail stays).',
      labelDeleteInput,
      () => fact('activity_email_label_delete'),
      async (ctx, i: z.infer<typeof labelDeleteInput>) => {
        await deleteLabel(await inbox(), actor(ctx), i)
        return { labelId: i.labelId, deleted: true }
      },
      { approvalRisk: 'destructive' },
    ),
    write(
      'email.mail_label',
      'Put a label on a mail or take it off.',
      mailLabelInput,
      (i: z.infer<typeof mailLabelInput>) => fact(i.on ? 'activity_email_mail_label_on' : 'activity_email_mail_label_off'),
      async (ctx, i: z.infer<typeof mailLabelInput>) => {
        await setMessageLabel(await inbox(), actor(ctx), i)
        return { messageId: i.messageId, labelId: i.labelId, on: i.on }
      },
    ),
    write(
      'email.mail_move',
      'Move a mail: archive, trash, spam, or back to the inbox. Nothing is deleted for good. Moving a mail from spam to the inbox ("Not spam") is remembered for this mailbox: later mail from that address goes to the inbox when SPF/DKIM/DMARC prove it is theirs. Moving a mail to spam forgets it again.',
      moveInput,
      (i: z.infer<typeof moveInput>) => fact('activity_email_mail_move', { folder: i.folder }),
      async (ctx, i: z.infer<typeof moveInput>) => {
        await moveMessage(await inbox(), actor(ctx), i)
        return { messageId: i.messageId, folder: i.folder }
      },
    ),
    write(
      'email.mail_mark_read',
      'Mark a mail read or unread.',
      markReadInput,
      (i: z.infer<typeof markReadInput>) => fact(i.read ? 'activity_email_mail_mark_read' : 'activity_email_mail_mark_unread'),
      async (ctx, i: z.infer<typeof markReadInput>) => {
        await setRead(await inbox(), actor(ctx), i)
        return { messageId: i.messageId, read: i.read }
      },
    ),
    write(
      'email.mail_star',
      'Star or unstar a mail.',
      starInput,
      (i: z.infer<typeof starInput>) => fact(i.starred ? 'activity_email_mail_star_on' : 'activity_email_mail_star_off'),
      async (ctx, i: z.infer<typeof starInput>) => {
        await setStarred(await inbox(), actor(ctx), i)
        return { messageId: i.messageId, starred: i.starred }
      },
    ),
    write(
      'email.mail_update_many',
      `Change several mails at once (the inbox list's selection): move them (folder), mark them read or unread, star or unstar them, or put a label on or off — at most ${BULK_MAIL_MAX}. Moves out of and into spam are remembered for the sender as in email.mail_move. Each mail is checked like the single-mail tools; errors names the ones that could not be changed and why, the others still change.`,
      updateManyInput,
      (i: z.infer<typeof updateManyInput>) => (i.messageIds.length === 1 ? fact('activity_email_mail_update_many_one') : fact('activity_email_mail_update_many', { count: i.messageIds.length })),
      async (ctx, i: z.infer<typeof updateManyInput>) => {
        const { messageIds, ...change } = i
        return updateMany(await inbox(), actor(ctx), { messageIds, change })
      },
    ),
    write(
      'email.mail_delete_forever',
      `Delete mails for good — only mails in Trash (move them there with email.mail_move first), at most ${BULK_MAIL_MAX}. Attachments, labels and the AI's notes go with them; this cannot be undone. errors names the ones that could not be deleted and why.`,
      deleteForeverInput,
      (i: z.infer<typeof deleteForeverInput>) => (i.messageIds.length === 1 ? fact('activity_email_mail_delete_forever_one') : fact('activity_email_mail_delete_forever', { count: i.messageIds.length })),
      async (ctx, i: z.infer<typeof deleteForeverInput>) => deleteForever(await inbox(), actor(ctx), i),
      { approvalRisk: 'destructive' },
    ),
    write(
      'email.mail_todo_to_task',
      'Make a task of your own (Memory › Tasks) from a to-do the AI found in a mail. Once per to-do.',
      todoInput,
      () => fact('activity_email_mail_todo_to_task'),
      async (ctx, i: z.infer<typeof todoInput>) => todoToTask(await inbox(), actor(ctx), i.todoId, (title) => createTask(ctx, title)),
    ),
    write(
      'email.mail_send',
      'Write, reply (all) or forward from a mailbox you read, with attachments (base64; the compose form’s limits). Not email.send_mail, the transactional sender.',
      sendInput,
      // Recipients only: subject and body stay out of the audit trail.
      (i: z.infer<typeof sendInput>) => fact('activity_email_mail_send', { to: i.to }),
      async (ctx, i: z.infer<typeof sendInput>) => {
        if (i.mode !== 'new' && !i.parentId) throw new InboxError('invalid', 'Pick the mail to reply to or forward first.')
        return sendMail(await send(), actor(ctx), {
          mailboxId: i.mailboxId,
          mode: i.mode,
          parentId: i.parentId ?? null,
          to: i.to,
          cc: i.cc,
          bcc: i.bcc,
          subject: i.subject,
          body: i.body,
          uploads: uploadsOf(i.attachments),
        })
      },
      { auditClass: 'external', approvalRisk: 'external' },
    ),
    write(
      'email.draft_create',
      'Save a draft in a mailbox you read (new mail, reply, reply all or forward), with attachments (base64). Nothing is sent; everyone who reads the mailbox sees it.',
      draftCreateInput,
      () => fact('activity_email_draft_create'),
      async (ctx, i: z.infer<typeof draftCreateInput>) =>
        draftOut(
          await createDraft(await inbox(), actor(ctx), {
            mailboxId: i.mailboxId,
            mode: i.mode,
            parentId: i.parentId ?? null,
            fields: i,
            uploads: uploadsOf(i.attachments),
          }),
        ),
    ),
    write(
      'email.draft_update',
      'Change a draft: only the fields you give, plus attachments added or removed. Needs the version you read; a draft changed elsewhere since is refused.',
      draftUpdateInput,
      () => fact('activity_email_draft_update'),
      async (ctx, i: z.infer<typeof draftUpdateInput>) =>
        draftOut(
          await updateDraft(await inbox(), actor(ctx), {
            draftId: i.draftId,
            version: i.version,
            ...(i.mailboxId ? { mailboxId: i.mailboxId } : {}),
            fields: i,
            uploads: uploadsOf(i.addAttachments),
            removeAttachmentIds: i.removeAttachmentIds,
          }),
        ),
    ),
    write(
      'email.draft_delete',
      'Delete a draft for good (with its attachments).',
      draftRefInput,
      () => fact('activity_email_draft_delete'),
      async (ctx, i: z.infer<typeof draftRefInput>) => {
        await deleteDraft(await inbox(), actor(ctx), i)
        return { draftId: i.draftId, deleted: true }
      },
      { approvalRisk: 'destructive' },
    ),
    write(
      'email.reply_suggestion_use',
      'Take up the AI’s suggested reply to a mail (preparedReplyDraftId from email.mail_read): it becomes a normal draft in Drafts, to change and send. Nothing is sent.',
      draftRefInput,
      () => fact('activity_email_reply_suggestion_use'),
      async (ctx, i: z.infer<typeof draftRefInput>) => draftOut(await useSuggestion(await inbox(), actor(ctx), i)),
    ),
    write(
      'email.reply_suggestion_dismiss',
      'Dismiss the AI’s suggested reply to a mail (only an untouched suggestion; a draft is deleted with email.draft_delete).',
      draftRefInput,
      () => fact('activity_email_reply_suggestion_dismiss'),
      async (ctx, i: z.infer<typeof draftRefInput>) => {
        await dismissSuggestion(await inbox(), actor(ctx), i)
        return { draftId: i.draftId, dismissed: true }
      },
    ),
    write(
      'email.draft_send',
      'Send a draft as it is saved. It leaves Drafts; the copy is in Sent. Replies stay in their thread.',
      draftRefInput,
      () => fact('activity_email_draft_send'),
      async (ctx, i: z.infer<typeof draftRefInput>) => sendDraft(await send(), actor(ctx), i),
      { auditClass: 'external', approvalRisk: 'external' },
    ),
    write(
      'email.log_cancel',
      'Owner/admin: cancel a scheduled (queued) company mail from Email › Logs.',
      cancelInput,
      () => fact('activity_email_log_cancel'),
      async (_ctx, i: z.infer<typeof cancelInput>) => {
        await cancel(i.id)
        return { id: i.id, cancelled: true }
      },
      { permission: ADMIN_ROLES, approvalRisk: 'destructive' },
    ),
    write(
      'email.signature_set',
      'Save your mail signature for a mailbox you read (plain text; empty removes it). Yours alone, in a shared mailbox too. The compose form puts it under new mail, replies and forwards from then on. email.signature_generate drafts one.',
      signatureSetInput,
      (i: z.infer<typeof signatureSetInput>) => fact(i.text.trim() === '' ? 'activity_email_signature_removed' : 'activity_email_signature_saved'),
      async (ctx, i: z.infer<typeof signatureSetInput>) => ({ text: await setSignature(await inbox(), actor(ctx), i) }),
    ),
  ]
}
