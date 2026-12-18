import type { DraftOrigin, DraftRow } from './draft-store'
import type { ThreadView } from './service'
import type { AttachmentRow, FolderCount, LabelRow, ListedMessage, MailPerson, MessageRow } from './store'
import type { TriageView } from './triage-store'
import type { Folder, LabelColor } from './types'
import { quotedReply } from './compose'
import { attachmentUrl, mailDocument, sanitizeMailHtml } from './html'
import { snippetOf } from './mime'
import { needsAction } from './todos'
import { FOLDERS } from './types'

/**
 * What the Inbox page gets (S4): plain, serialisable views of the reader's own
 * mail. HTML bodies arrive sanitized and wrapped as the iframe's srcdoc.
 */

export const FOLDER_LABELS: Record<Folder, string> = {
  inbox: 'Inbox',
  sent: 'Sent',
  spam: 'Spam',
  trash: 'Trash',
  archive: 'Archive',
}

export type FolderView = { folder: Folder; label: string; total: number; unread: number }

export type MessageListItem = {
  id: string
  from: MailPerson
  subject: string
  snippet: string
  receivedAt: string
  unread: boolean
  starred: boolean
  hasAttachments: boolean
  labelIds: string[]
  /** Something to do that nobody made a task of yet. */
  needsAction: boolean
}

export type DraftListItem = {
  id: string
  version: number
  mode: DraftRow['mode']
  /** The mail it answers or forwards. */
  parentId: string | null
  /** The To field as typed. */
  to: string
  subject: string
  snippet: string
  updatedAt: string
  hasAttachments: boolean
  origin: DraftOrigin
}

export function draftItem(d: DraftRow & { hasAttachments: boolean }): DraftListItem {
  return {
    id: d.id,
    version: d.version,
    mode: d.mode,
    parentId: d.parentId,
    to: d.to,
    subject: d.subject,
    snippet: snippetOf(d.body),
    updatedAt: d.updatedAt.toISOString(),
    hasAttachments: d.hasAttachments,
    origin: d.origin,
  }
}

export type LabelView = { id: string; name: string; color: LabelColor }

export function labelView(l: LabelRow): LabelView {
  return { id: l.id, name: l.name, color: l.color }
}

export type AttachmentView = {
  id: string
  filename: string
  contentType: string
  sizeBytes: number
  blocked: boolean
  /** False for mail sent from here: only the metadata is kept, nothing to download (S5). */
  kept: boolean
  /** Same-origin download path. */
  href: string
}

export type MailBody =
  | { kind: 'html'; srcdoc: string; remoteImages: boolean }
  | { kind: 'text'; text: string }
  | { kind: 'empty' }

export type ReaderMessage = {
  id: string
  folder: Folder
  from: MailPerson
  to: MailPerson[]
  cc: MailPerson[]
  /** Only on the sender's own copy (S5). */
  bcc: MailPerson[]
  subject: string
  /** The first words of the body: what a collapsed mail in the conversation shows. */
  snippet: string
  receivedAt: string
  unread: boolean
  starred: boolean
  body: MailBody
  attachments: AttachmentView[]
  /** Written by the AI when the mail arrived; null = not read, or nothing to show. */
  notes: MailNotes | null
  /** A reply the AI prepared, waiting for the reader; null = none (or sent, or discarded). */
  preparedReply: PreparedReply | null
}

/** `suggested`: nobody took it up yet, so it is on this mail only, not in Drafts. */
export type PreparedReply = { draftId: string; version: number; text: string; suggested: boolean }

/** The draft's own words: without the quoted mail below them, when that is still as it was added. */
function preparedOf(d: DraftRow | undefined, parent: MessageRow): PreparedReply | null {
  if (!d) return null
  const quote = quotedReply(parent)
  return { draftId: d.id, version: d.version, suggested: d.suggested, text: d.body.endsWith(quote) ? d.body.slice(0, -quote.length) : d.body }
}

export type MailNotes = {
  summary: string | null
  todos: Array<{ id: string; text: string; taken: 'me' | 'other' | null }>
}

function notesOf(t: TriageView | undefined, userId: string): MailNotes | null {
  if (!t || t.needsAction === null) return null
  return {
    summary: t.summary,
    todos: t.todos.map((x) => ({ id: x.id, text: x.text, taken: x.takenBy === null ? null : x.takenBy === userId ? 'me' : 'other' })),
  }
}

export type ReaderView = {
  /** The opened mail (actions apply to it). */
  id: string
  folder: Folder
  subject: string
  unread: boolean
  starred: boolean
  /** The thread, newest first (wish 3908cf84), the opened mail included. */
  messages: ReaderMessage[]
  /** Some mail in the thread has remote images that are blocked now. */
  remoteImagesBlocked: boolean
  imagesShown: boolean
}

export function folderViews(counts: Record<Folder, FolderCount>): FolderView[] {
  return FOLDERS.map((folder) => ({ folder, label: FOLDER_LABELS[folder], ...counts[folder] }))
}

export function listItem(m: ListedMessage, notes: TriageView | undefined): MessageListItem {
  return {
    id: m.id,
    from: m.from,
    subject: m.subject,
    snippet: m.snippet,
    receivedAt: m.receivedAt.toISOString(),
    unread: m.readAt === null,
    starred: m.starred,
    hasAttachments: m.hasAttachments,
    labelIds: m.labelIds,
    needsAction: needsAction(notes),
  }
}

function bodyOf(m: MessageRow, attachments: AttachmentRow[], opts: { origin: string; images: boolean }): MailBody {
  if (m.htmlBody !== null) {
    const inline = new Map(attachments.filter((a) => a.contentId !== null && !a.blocked).map((a) => [a.contentId!, a.id]))
    const { html, remoteImages } = sanitizeMailHtml(m.htmlBody, { ...opts, inline })
    return { kind: 'html', srcdoc: mailDocument(html, opts), remoteImages }
  }
  if (m.textBody !== null && m.textBody.trim() !== '') return { kind: 'text', text: m.textBody }
  return { kind: 'empty' }
}

export type ReaderNotes = { userId: string; triage: Map<string, TriageView>; prepared: Map<string, DraftRow> }

export function readerView(thread: ThreadView, opts: { origin: string; images: boolean }, notes: ReaderNotes): ReaderView {
  // The store gives the thread oldest first; the reader shows the newest mail on top.
  const messages = [...thread.messages].reverse().map((m): ReaderMessage => {
    const attachments = thread.attachments.get(m.id) ?? []
    return {
      id: m.id,
      folder: m.folder,
      from: m.from,
      to: m.to,
      cc: m.cc,
      bcc: m.bcc,
      subject: m.subject,
      snippet: m.snippet,
      receivedAt: m.receivedAt.toISOString(),
      unread: m.readAt === null,
      starred: m.starred,
      body: bodyOf(m, attachments, opts),
      attachments: attachments.map((a) => ({
        id: a.id,
        filename: a.filename ?? 'attachment',
        contentType: a.contentType,
        sizeBytes: a.sizeBytes,
        blocked: a.blocked,
        kept: m.rawS3Key !== null,
        href: attachmentUrl('', a.id, false),
      })),
      notes: notesOf(notes.triage.get(m.id), notes.userId),
      preparedReply: preparedOf(notes.prepared.get(m.id), m),
    }
  })
  const open = thread.message
  return {
    id: open.id,
    folder: open.folder,
    subject: open.subject,
    unread: open.readAt === null,
    starred: open.starred,
    messages,
    remoteImagesBlocked: !opts.images && messages.some((m) => m.body.kind === 'html' && m.body.remoteImages),
    imagesShown: opts.images,
  }
}
