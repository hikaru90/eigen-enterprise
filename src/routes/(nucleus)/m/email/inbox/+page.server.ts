import { m } from '$lib/paraglide/messages.js'
import type { DraftFields, DraftView } from '../../../../../lib/core-modules/email/inbox/drafts'
import type { ComposeDraft, SavedDraft, Upload } from '../../../../../lib/core-modules/email/inbox/send'
import type { MoveTarget } from '../../../../../lib/core-modules/email/inbox/types'
import type { Actions, PageServerLoad } from './$types'
import type { deleteForever } from '../../../../../lib/core-modules/email/inbox/service'
import { randomUUID } from 'node:crypto'
import { KernelError } from '$lib/kernel/errors'
import { appKernel } from '$lib/server/boot'
import { error, fail, redirect } from '@sveltejs/kit'
import type { ErrorReport } from '$lib/errors/agent-report'
import { loadEmbed } from '$lib/module-host/embed'
import { errorReport } from '$lib/server/errors/report'
import { personRun } from '$lib/server/org/person-run'
import { sendDraft } from '../../../../../lib/core-modules/email/inbox/draft-send'
import { createDraft, deleteDraft, dismissSuggestion, draftCount, listDrafts, updateDraft, useSuggestion } from '../../../../../lib/core-modules/email/inbox/drafts'
import { InboxError } from '../../../../../lib/core-modules/email/inbox/errors'
import { inboxDeps, sendDeps } from '../../../../../lib/core-modules/email/inbox/live'
import { composeDraft, composeSaved, sendMail } from '../../../../../lib/core-modules/email/inbox/send'
import {
  assignPersonalMailbox,
  createLabel,
  deleteLabel,
  folderCounts,
  getThread,
  listFolder,
  listLabels,
  mailboxAdmin,
  messageLabelIds,
  moveMessage,
  readableMailboxes,
  setMessageLabel,
  setRead,
  setStarred,
  updateMany,
  type MailChange,
} from '../../../../../lib/core-modules/email/inbox/service'
import { setSignature } from '../../../../../lib/core-modules/email/inbox/signatures'
import { preparedReplies, todoToTask, triageOf } from '../../../../../lib/core-modules/email/inbox/todos'
import { COMPOSE_MODES, type ComposeMode } from '../../../../../lib/core-modules/email/inbox/types'
import { isUuid, parseInboxQuery } from '../../../../../lib/core-modules/email/inbox/url'
import {
  draftItem,
  folderViews,
  labelView,
  listItem,
  readerView,
} from '../../../../../lib/core-modules/email/inbox/view'
import { syncMailReceiving } from '../../../../../lib/core-modules/email/platform/receiving-sync'
import { emailPlatform } from '../../../../../lib/core-modules/email/platform/service'
import { act, field, receivingReport, requireMember } from '../access.server'
import { INBOX_DEPENDENCY } from './dependency'

/**
 * Email › Inbox (plan/email-inbox.md §4, S4): the mailboxes you read, one
 * folder's mail, and the open thread. Everything goes through the inbox
 * service's access rule; a mailbox or mail you may not read is "not found".
 * Opening a mail does not mark it read here — the page posts ?/read.
 * S5: `?compose=…` opens the compose form (prefilled for a reply or forward of
 * the opened mail); ?/send sends it from a mailbox you read.
 * Drafts: `?view=drafts` lists the mailbox's drafts, `?draft=…` opens one in the compose form;
 * ?/saveDraft keeps what is typed (autosave and the button), ?/send of a saved draft removes it.
 * Calendar K7: an appointment found in an opened mail of your own personal
 * mailbox shows on it (Accept / Edit in Calendar / Dismiss) — only while the
 * Calendar plugin is on, and only to you: Calendar's `calendar.mail-proposal` embed
 * (plan/phase-module-releases.md §11), which owns its Accept / Dismiss actions.
 */

export const load: PageServerLoad = async (event) => {
  const { locals, url, depends } = event
  depends(INBOX_DEPENDENCY)
  const me = await requireMember(locals)
  const query = parseInboxQuery(url.searchParams)
  if (!query.ok) error(404, 'Not found')
  const { state } = query
  const deps = await inboxDeps()
  const boxes = await readableMailboxes(deps, me.userId)
  if (boxes.length === 0) {
    // Nothing is readable: a named mailbox or mail is not found, like for anyone else.
    if (state.box || state.m || state.draft) error(404, state.m ? 'No such mail.' : 'No such mailbox.')
    return { inbox: null, start: await startState(me) }
  }

  let thread: Awaited<ReturnType<typeof getThread>> | null = null
  if (state.m) {
    try {
      thread = await getThread(deps, me.userId, state.m)
    } catch (err) {
      if (err instanceof InboxError && err.code === 'not_found') error(404, 'No such mail.')
      throw err
    }
  }
  const saved = state.draft
    ? await composeSaved(deps, me.userId, { draftId: state.draft, mailboxId: state.box ?? boxes[0]!.id })
    : null
  const boxId = state.box ?? thread?.message.mailboxId ?? saved?.mailboxId ?? boxes[0]!.id
  const box = boxes.find((b) => b.id === boxId)
  if (!box) error(404, 'No such mailbox.')
  if (thread && thread.message.mailboxId !== box.id) error(404, 'No such mail.')
  // Starred and a label are views across folders; otherwise one folder (the opened mail's, else the Inbox).
  const crossView = state.view !== null || state.label !== null
  const folder = crossView ? null : (state.folder ?? thread?.message.folder ?? 'inbox')
  const labels = await listLabels(deps, me.userId, box.id)
  const label = state.label ? labels.find((l) => l.id === state.label) : null
  if (state.label && !label) error(404, 'No such label.')

  let searchError: ErrorReport | null = null
  let messages: Awaited<ReturnType<typeof listFolder>> = []
  const inDrafts = state.view === 'drafts'
  try {
    if (!inDrafts) messages = await listFolder(deps, me.userId, {
      mailboxId: box.id,
      ...(folder ? { folder } : {}),
      ...(state.view === 'starred' ? { view: state.view } : {}),
      ...(label ? { labelId: label.id } : {}),
      search: state.q,
      filter: state.filter,
      sort: state.sort,
    })
  } catch (err) {
    if (!(err instanceof InboxError && err.code === 'invalid')) throw err
    searchError = errorReport(err, {
      attempted: 'Searching and filtering a mailbox in the inbox',
      input: { q: state.q, filter: state.filter, sort: state.sort },
      plain: () => err.message,
      nextSteps: [
        'The inbox refused the search or filter (InboxError "invalid", modules/email/inbox/service.ts listFolder); the input shows what the address bar asked for.',
      ],
    })
  }

  let compose: ComposeDraft | null = saved?.compose ?? null
  if (state.compose) {
    try {
      compose = await composeDraft(deps, me.userId, {
        mailboxId: box.id,
        mode: state.compose,
        parentId: thread?.message.id ?? null,
      })
    } catch (err) {
      if (err instanceof InboxError && err.code === 'not_found') error(404, 'No such mail.')
      throw err
    }
  }

  const listNotes = await triageOf(deps, messages)
  const threadNotes = thread ? await triageOf(deps, thread.messages) : new Map()

  const prepared = thread ? await preparedReplies(deps, thread.messages) : new Map()

  // The embed (calendar.mail-proposal) finds the proposal for the mail in ?m= itself.
  const proposal =
    thread && box.kind === 'personal' ? await loadEmbed(event, 'calendar.mail-proposal') : null

  return {
    start: null,
    inbox: {
      boxes: await Promise.all(boxes.map(async (b) => ({
        id: b.id,
        address: b.address,
        displayName: b.displayName,
        kind: b.kind,
        disabled: b.disabled,
        // What the sidebar's Email number adds up (shell.attention): unread in the Inbox, disabled mailboxes left out.
        unread: b.disabled ? 0 : (await folderCounts(deps, me.userId, b.id)).inbox.unread,
      }))),
      box: { id: box.id, address: box.address, kind: box.kind, disabled: box.disabled },
      folder,
      view: state.view,
      label: label ? labelView(label) : null,
      filter: state.filter,
      sort: state.sort,
      q: state.q,
      searchError,
      folders: folderViews(await folderCounts(deps, me.userId, box.id)),
      labels: labels.map(labelView),
      messages: messages.map((m) => listItem(m, listNotes.get(m.id))),
      drafts: inDrafts ? (await listDrafts(deps, me.userId, box.id)).map(draftItem) : null,
      draftCount: await draftCount(deps, me.userId, box.id),
      reader: thread ? readerView(
            thread,
            { origin: url.origin, images: state.images },
            { userId: me.userId, triage: threadNotes, prepared },
          ) : null,
      readerLabelIds: thread ? await messageLabelIds(deps, me.userId, thread.message.id) : [],
      receivingOff: me.isAdmin ? await receivingOffFor(box.address) : null,
      compose,
      sent: state.sent,
      proposal,
    },
  }
}

/**
 * No mailbox yet: what stands between this person and their inbox. The owner or an admin can
 * create their own mailbox right here (on a verified domain); a member is told who assigns one.
 */
async function startState(me: { userId: string; isAdmin: boolean }) {
  if (!me.isAdmin) return { canCreate: false as const }
  const admin = await mailboxAdmin(await inboxDeps(), me.userId)
  const self = admin.members.find((m) => m.id === me.userId)
  return {
    canCreate: true as const,
    domains: admin.domains.map((d) => ({ id: d.id, name: d.name })),
    suggested: self?.suggested ?? null,
  }
}

/** For the owner and admins: the mailbox's domain doesn't receive mail yet (sending already works). */
async function receivingOffFor(
  address: string,
): Promise<{ domainId: string; domain: string } | null> {
  const domainName = address.slice(address.lastIndexOf('@') + 1)
  const d = (await emailPlatform().listDomains()).find((x) => x.name === domainName)
  return d && !d.receiving ? { domainId: d.id, domain: d.name } : null
}

const messageAction = (
  name: string,
  run: (userId: string, messageId: string, form: FormData) => Promise<void>,
) =>
  (async ({ locals, request }) => {
    const me = await requireMember(locals)
    const form = await request.formData()
    return act(name, `Changing a mail in the inbox (${name})`, async () => {
      const messageId = field(form, 'messageId')
      if (!isUuid(messageId)) throw new InboxError('not_found', m.email_inbox_no_such_mail())
      await run(me.userId, messageId, form)
      return { messageId }
    })
  }) satisfies Actions[string]

/**
 * The list's selection bar (?/bulk): `do` names the one change, `messageId` repeats per selected mail.
 * `label:<id>` / `unlabel:<id>` put a label on every selected mail or take it off.
 */
function bulkChange(form: FormData): MailChange {
  const what = field(form, 'do')
  switch (what) {
    case 'read':
      return { read: true }
    case 'unread':
      return { read: false }
    case 'star':
      return { starred: true }
    case 'unstar':
      return { starred: false }
    case 'inbox':
    case 'archive':
    case 'trash':
    case 'spam':
      return { folder: what }
  }
  const [kind, labelId] = what.split(':')
  if ((kind === 'label' || kind === 'unlabel') && isUuid(labelId ?? '')) {
    return { label: { labelId: labelId!, on: kind === 'label' } }
  }
  throw new InboxError('invalid', m.email_inbox_no_such_change())
}

/** The compose form's files (empty file inputs post a nameless empty part, which is no attachment). */
async function uploadsOf(form: FormData): Promise<Upload[]> {
  const out: Upload[] = []
  for (const v of form.getAll('attachments')) {
    if (typeof v === 'string' || (v.size === 0 && v.name === '')) continue
    out.push({
      filename: v.name,
      contentType: v.type,
      bytes: new Uint8Array(await v.arrayBuffer()),
    })
  }
  return out
}

/** The compose form's text fields; the body keeps its own spacing (field() would trim it). */
function textFields(form: FormData): DraftFields {
  const raw = (key: string) => {
    const v = form.get(key)
    return typeof v === 'string' ? v : ''
  }
  return { to: raw('to'), cc: raw('cc'), bcc: raw('bcc'), subject: raw('subject'), body: raw('body') }
}

/** Which saved draft (and which version of it) a form was made from; null before the first save. */
function draftRef(form: FormData): { draftId: string; version: number } | null {
  const draftId = field(form, 'draftId')
  if (draftId === '') return null
  const version = Number(field(form, 'draftVersion'))
  if (!isUuid(draftId) || !Number.isInteger(version) || version < 1)
    throw new InboxError('not_found', m.email_inbox_no_such_draft())
  return { draftId, version }
}

const savedView = (d: DraftView): SavedDraft => ({
  id: d.id,
  version: d.version,
  origin: d.origin,
  attachments: d.attachments.map((a) => ({
    id: a.id,
    filename: a.filename,
    sizeBytes: a.sizeBytes,
  })),
  gone: false,
})

/** What was opened to write: mailbox, mode and the mail it answers. */
function composeTarget(form: FormData): { mailboxId: string; mode: ComposeMode; parentId: string | null } {
  const mailboxId = field(form, 'mailboxId')
  if (!isUuid(mailboxId)) throw new InboxError('not_found', m.email_inbox_no_such_mailbox())
  const mode = field(form, 'mode')
  if (!(COMPOSE_MODES as readonly string[]).includes(mode))
    throw new InboxError('invalid', m.email_inbox_form_no_send())
  const parent = field(form, 'parentId')
  if (parent !== '' && !isUuid(parent)) throw new InboxError('not_found', m.email_inbox_no_such_mail())
  return { mailboxId, mode: mode as ComposeMode, parentId: parent === '' ? null : parent }
}

const idsOf = (form: FormData, key: string) =>
  form.getAll(key).filter((v): v is string => typeof v === 'string' && isUuid(v))

async function saveForm(userId: string, form: FormData): Promise<DraftView> {
  const deps = await inboxDeps()
  const ref = draftRef(form)
  const target = composeTarget(form)
  const fields = textFields(form)
  const uploads = await uploadsOf(form)
  if (ref)
    return updateDraft(deps, userId, {
      ...ref,
      ...(target.mode === 'new' ? { mailboxId: target.mailboxId } : {}),
      fields,
      uploads,
      removeAttachmentIds: idsOf(form, 'removeAttachment'),
    })
  const copyFrom = field(form, 'copyFrom')
  return createDraft(deps, userId, {
    ...target,
    fields,
    uploads,
    ...(isUuid(copyFrom)
      ? { copyAttachments: { draftId: copyFrom, ids: idsOf(form, 'copyAttachment') } }
      : {}),
  })
}

/** `act`, and a refused draft also says whether it changed elsewhere or is gone (the form offers a way out). */
async function actOnDraft<T extends Record<string, unknown>>(
  name: string,
  attempted: string,
  run: () => Promise<T>,
) {
  let code: InboxError['code'] | null = null
  const out = await act(name, attempted, async () => {
    try {
      return await run()
    } catch (err) {
      if (err instanceof InboxError) code = err.code
      throw err
    }
  })
  return 'status' in out && code ? fail(out.status as number, { ...(out.data as object), code }) : out
}

export const actions: Actions = {
  saveDraft: async ({ locals, request }) => {
    const me = await requireMember(locals)
    const form = await request.formData()
    return actOnDraft('saveDraft', 'Saving a mail draft in the inbox', async () => ({
      draft: savedView(await saveForm(me.userId, form)),
    }))
  },
  deleteDraft: async ({ locals, request }) => {
    const me = await requireMember(locals)
    const form = await request.formData()
    return actOnDraft('deleteDraft', 'Deleting a mail draft in the inbox', async () => {
      const ref = draftRef(form)
      if (!ref) throw new InboxError('not_found', m.email_inbox_no_such_draft())
      await deleteDraft(await inboxDeps(), me.userId, ref)
      return { draftId: ref.draftId }
    })
  },
  // An AI reply suggestion on a mail (wish 2026-12-18): "Use reply" makes it a normal draft and opens
  // it in the compose form (`open`, the page's own draft link); "Dismiss" lets it go.
  useSuggestion: async ({ locals, request, url }) => {
    const me = await requireMember(locals)
    const form = await request.formData()
    const out = await actOnDraft('useSuggestion', 'Using a suggested mail reply in the inbox', async () => {
      const ref = draftRef(form)
      if (!ref) throw new InboxError('not_found', m.email_inbox_no_such_draft())
      return { draftId: (await useSuggestion(await inboxDeps(), me.userId, ref)).id }
    })
    if ('status' in out) return out
    const open = new URL(field(form, 'open') || url.pathname, url)
    if (open.origin !== url.origin) throw error(400, 'The reply link must stay on this site.')
    redirect(303, `${open.pathname}${open.search}`)
  },
  dismissSuggestion: async ({ locals, request }) => {
    const me = await requireMember(locals)
    const form = await request.formData()
    return actOnDraft('dismissSuggestion', 'Dismissing a suggested mail reply in the inbox', async () => {
      const ref = draftRef(form)
      if (!ref) throw new InboxError('not_found', m.email_inbox_no_such_draft())
      await dismissSuggestion(await inboxDeps(), me.userId, ref)
      return { draftId: ref.draftId }
    })
  },
  send: async ({ locals, request }) => {
    const me = await requireMember(locals)
    const form = await request.formData()
    // A saved draft: what is on screen is saved into it first (refused if it changed elsewhere), then sent.
    let draft: SavedDraft | null = null
    const out = await actOnDraft('send', 'Sending a mail from the inbox', async () => {
      if (draftRef(form)) {
        draft = savedView(await saveForm(me.userId, form))
        return { sent: await sendDraft(await sendDeps(), me.userId, { draftId: draft.id, version: draft.version }) }
      }
      const sent = await sendMail(await sendDeps(), me.userId, {
        ...composeTarget(form),
        ...textFields(form),
        uploads: await uploadsOf(form),
      })
      return { sent }
    })
    // A refused send keeps the draft; the form goes on from the version just saved.
    return 'status' in out && draft ? fail(out.status as number, { ...(out.data as object), draft }) : out
  },
  /** One of a mail's to-dos becomes the person's own task, through Memory's task tool. */
  todoTask: async ({ locals, request }) => {
    const me = await requireMember(locals)
    const form = await request.formData()
    return act('todoTask', 'Making a task from a mail’s to-do', async () => {
      const todoId = field(form, 'todoId')
      if (!isUuid(todoId)) throw new InboxError('not_found', m.email_inbox_no_such_todo())
      return todoToTask(await inboxDeps(), me.userId, todoId, async (title) => {
        const out = await personRun<{ task: { id: string } }>({ id: me.userId }, 'memory.create_task', { title })
        return { taskId: out.task.id }
      })
    })
  },
  /** The owner or an admin gives themself a personal mailbox from the empty Inbox. */
  createMine: async ({ locals, request }) => {
    const me = await requireMember(locals)
    const form = await request.formData()
    return act('createMine', 'Creating my own mailbox from the empty inbox', async () => {
      const box = await assignPersonalMailbox(await inboxDeps(), me.userId, {
        memberId: me.userId,
        localPart: field(form, 'localPart'),
        domainId: field(form, 'domainId'),
      })
      const receivingError = receivingReport(
        await syncMailReceiving(),
        'Syncing the Amazon SES receipt rules after creating my mailbox',
      )
      return { address: box.address, ...(receivingError ? { receivingError } : {}) }
    })
  },
  /** The signature dialog: this person's own signature for one mailbox; empty removes it. */
  saveSignature: async ({ locals, request }) => {
    const me = await requireMember(locals)
    const form = await request.formData()
    return act('saveSignature', 'Saving my mail signature', async () => {
      const mailboxId = field(form, 'mailboxId')
      if (!isUuid(mailboxId)) throw new InboxError('not_found', m.email_inbox_no_such_mailbox())
      return { signature: await setSignature(await inboxDeps(), me.userId, { mailboxId, text: field(form, 'text') }) }
    })
  },
  createLabel: async ({ locals, request }) => {
    const me = await requireMember(locals)
    const form = await request.formData()
    return act('createLabel', 'Creating a label in the inbox', async () => {
      const mailboxId = field(form, 'mailboxId')
      if (!isUuid(mailboxId)) throw new InboxError('not_found', m.email_inbox_no_such_mailbox())
      const label = await createLabel(await inboxDeps(), me.userId, {
        mailboxId,
        name: field(form, 'name'),
        color: field(form, 'color'),
      })
      return { labelId: label.id }
    })
  },
  deleteLabel: async ({ locals, request }) => {
    const me = await requireMember(locals)
    const form = await request.formData()
    return act('deleteLabel', 'Deleting a label in the inbox', async () => {
      const labelId = field(form, 'labelId')
      if (!isUuid(labelId)) throw new InboxError('not_found', m.email_inbox_no_such_label())
      await deleteLabel(await inboxDeps(), me.userId, { labelId })
      return {}
    })
  },
  label: messageAction('label', async (userId, messageId, form) => {
    const labelId = field(form, 'labelId')
    if (!isUuid(labelId)) throw new InboxError('not_found', m.email_inbox_no_such_label())
    await setMessageLabel(await inboxDeps(), userId, {
      messageId,
      labelId,
      on: field(form, 'on') === '1',
    })
  }),
  read: messageAction('read', async (userId, messageId) =>
    setRead(await inboxDeps(), userId, { messageId, read: true }),
  ),
  unread: messageAction('unread', async (userId, messageId) =>
    setRead(await inboxDeps(), userId, { messageId, read: false }),
  ),
  star: messageAction('star', async (userId, messageId) =>
    setStarred(await inboxDeps(), userId, { messageId, starred: true }),
  ),
  unstar: messageAction('unstar', async (userId, messageId) =>
    setStarred(await inboxDeps(), userId, { messageId, starred: false }),
  ),
  /** One change on every selected mail (email.mail_update_many); refused mails come back under `errors`. */
  bulk: async ({ locals, request }) => {
    const me = await requireMember(locals)
    const form = await request.formData()
    return act('bulk', 'Changing the selected mails in the inbox', async () => {
      const messageIds = form.getAll('messageId').filter((v): v is string => typeof v === 'string' && isUuid(v))
      return updateMany(await inboxDeps(), me.userId, { messageIds, change: bulkChange(form) })
    })
  },
  /** Deletes the selected (or the open) mails for good — only from Trash (email.mail_delete_forever). */
  deleteForever: async ({ locals, request }) => {
    const me = await requireMember(locals)
    const form = await request.formData()
    return act('deleteForever', 'Deleting mails in Trash for good', async () => {
      const messageIds = form.getAll('messageId').filter((v): v is string => typeof v === 'string' && isUuid(v))
      // Through the registry, so the permanent delete is a logged tool.executed kernel event (GoBD). The
      // person confirmed it here, like every other change on this page: no approval to wait for. An
      // agent's or a co-worker's call of the tool still waits.
      try {
        return (await (await appKernel()).registry.execute(
          'email.mail_delete_forever',
          { messageIds },
          { principal: { id: me.userId, kind: 'human', roles: [me.isAdmin ? 'admin' : 'member'] }, requestId: randomUUID() },
          { ownClick: true },
        )) as Awaited<ReturnType<typeof deleteForever>>
      } catch (err) {
        if (err instanceof KernelError) throw new InboxError('invalid', err.message)
        throw err
      }
    })
  },
  move: messageAction('move', async (userId, messageId, form) =>
    moveMessage(await inboxDeps(), userId, {
      messageId,
      folder: field(form, 'folder') as MoveTarget,
    }),
  ),
}
