import type { MailboxSendInput } from '../owlery/service'
import type { SendDeps } from './send'
import { describe, expect, it } from 'vitest'
import type { ToolContext, ToolDescriptor } from '$lib/kernel/types'
import { fakeRawMailSource } from './raw-source'
import { BUCKET } from './receipt-fixtures'
import { assignPersonalMailbox, createSharedMailbox, getMessage } from './service'
import { fixture, message } from './test-fixtures'
import { EMAIL_INBOX_READ_TOOLS, EMAIL_INBOX_WRITE_TOOLS } from './tool-names'
import { createInboxTools } from './tools'

/** email.mailbox_* / mail_* / label_* — the agent's hands on the inbox, as the calling person. */

const as = (id: string): ToolContext => ({ principal: { id, kind: 'human', roles: ['member'] }, requestId: 'r' })

async function setup() {
  const f = fixture()
  const ana = await assignPersonalMailbox(f.deps, 'olga', { memberId: 'ana', localPart: 'ana.lind', domainId: 'd-1' })
  const sales = await createSharedMailbox(f.deps, 'olga', { groupId: 'g-sales', localPart: 'sales', domainId: 'd-1' })
  const sent: MailboxSendInput[] = []
  const sendDeps: SendDeps = {
    inbox: f.deps,
    transport: {
      sendMailboxMail: async (input) => {
        sent.push(input)
        return { sesMessageId: `ses-out-${sent.length}` }
      },
    },
    raw: fakeRawMailSource(),
    bucket: async () => BUCKET,
  }
  let syncs = 0
  const cancelled: string[] = []
  const tools = createInboxTools({
    inbox: async () => f.deps,
    send: async () => sendDeps,
    syncReceiving: async () => {
      syncs++
      return null
    },
    cancelScheduled: async (id) => {
      cancelled.push(id)
    },
    pdf: { browser: { executablePath: () => null, isExecutable: async () => false } },
    signatureFacts: async (ctx) => ({ name: ctx.principal.id === 'ana' ? 'Ana Muster' : null, title: 'Head of Sales', company: 'Acme GmbH' }),
  })
  const t = (name: string): ToolDescriptor => {
    const found = tools.find((x) => x.name === name)
    if (!found) throw new Error(name)
    return found
  }
  const mail = message(ana.id, { id: '11111111-1111-4111-8111-111111111111' })
  await f.store.insertReceived({ ...mail, sesMessageId: 'ses-1' }, [
    {
      id: 'a-1',
      messageId: mail.id,
      partIndex: 0,
      filename: 'invoice.pdf',
      contentType: 'application/pdf',
      sizeBytes: 10,
      contentId: null,
      checksum: 'x',
      blocked: false,
      createdAt: mail.createdAt,
    },
  ])
  return { ...f, ana, sales, sent, tools, t, mail, syncs: () => syncs, cancelled }
}

describe('createInboxTools', () => {
  it('builds exactly the named tools; every write declares risk and activity', async () => {
    const { tools } = await setup()
    expect(tools.map((t) => t.name).sort()).toEqual([...EMAIL_INBOX_READ_TOOLS, ...EMAIL_INBOX_WRITE_TOOLS].sort())
    for (const tool of tools) {
      if ((EMAIL_INBOX_WRITE_TOOLS as readonly string[]).includes(tool.name)) {
        expect(tool.auditClass, tool.name).not.toBe('read')
        expect(tool.approvalRisk, tool.name).toBeDefined()
        expect(tool.activity, tool.name).toBeDefined()
      } else expect(tool.auditClass, tool.name).toBe('read')
    }
  })
})

describe('reading', () => {
  it('lists only the mailboxes the caller reads', async () => {
    const { t, ana, sales } = await setup()
    expect(((await t('email.mailbox_list').handler(as('ana'), {})) as { mailboxes: { id: string }[] }).mailboxes.map((b) => b.id)).toEqual([ana.id, sales.id])
    expect(((await t('email.mailbox_list').handler(as('ben'), {})) as { mailboxes: unknown[] }).mailboxes).toEqual([])
  })

  it('lists and searches a folder; another person gets not found', async () => {
    const { t, ana, mail } = await setup()
    const out = (await t('email.mail_list').handler(as('ana'), { mailboxId: ana.id, folder: 'inbox', search: 'Hello' })) as {
      messages: { id: string; hasAttachments: boolean }[]
      labels: unknown[]
    }
    expect(out.messages.map((m) => [m.id, m.hasAttachments])).toEqual([[mail.id, true]])
    const none = (await t('email.mail_list').handler(as('ana'), { mailboxId: ana.id, folder: 'inbox', search: 'zzz' })) as { messages: unknown[] }
    expect(none.messages).toEqual([])
    await expect(t('email.mail_list').handler(as('ben'), { mailboxId: ana.id, folder: 'inbox' })).rejects.toMatchObject({ code: 'not_found' })
  })

  it('reads a thread with its attachment metadata', async () => {
    const { t, mail } = await setup()
    const out = (await t('email.mail_read').handler(as('ana'), { messageId: mail.id })) as {
      messages: { id: string; textBody: string; attachments: { filename: string; sizeBytes: number }[] }[]
    }
    expect(out.messages[0]).toMatchObject({ id: mail.id, textBody: 'Hi Ana, how are you?' })
    expect(out.messages[0]!.attachments).toEqual([{ id: 'a-1', filename: 'invoice.pdf', contentType: 'application/pdf', sizeBytes: 10, blocked: false }])
    await expect(t('email.mail_read').handler(as('ben'), { messageId: mail.id })).rejects.toMatchObject({ code: 'not_found' })
  })
})

describe('working mail', () => {
  it('marks read, stars, moves and labels through the service', async () => {
    const { t, deps, mail, ana } = await setup()
    await t('email.mail_mark_read').handler(as('ana'), { messageId: mail.id, read: true })
    await t('email.mail_star').handler(as('ana'), { messageId: mail.id, starred: true })
    await t('email.mail_move').handler(as('ana'), { messageId: mail.id, folder: 'archive' })
    const label = (await t('email.label_create').handler(as('ana'), { mailboxId: ana.id, name: 'Invoices', color: 'sky' })) as { id: string }
    await t('email.mail_label').handler(as('ana'), { messageId: mail.id, labelId: label.id, on: true })
    const after = await getMessage(deps, 'ana', mail.id)
    expect([after.readAt !== null, after.starred, after.folder]).toEqual([true, true, 'archive'])
    expect(await deps.store.messageLabelIds(mail.id)).toEqual([label.id])
    await t('email.label_delete').handler(as('ana'), { labelId: label.id })
    expect(await deps.store.listLabels(ana.id)).toEqual([])
  })

  it('changes several mails at once; a mail the caller does not read lands in errors', async () => {
    const { t, deps, mail, ana } = await setup()
    const label = (await t('email.label_create').handler(as('ana'), { mailboxId: ana.id, name: 'Invoices', color: 'sky' })) as { id: string }
    const stranger = '00000000-0000-4000-8000-000000000000'
    const out = (await t('email.mail_update_many').handler(as('ana'), {
      messageIds: [mail.id, stranger],
      read: true,
      starred: true,
      label: { labelId: label.id, on: true },
      folder: 'archive',
    })) as { updated: string[]; errors: { messageId: string }[] }
    expect(out.updated).toEqual([mail.id])
    expect(out.errors.map((e) => e.messageId)).toEqual([stranger])
    const after = await getMessage(deps, 'ana', mail.id)
    expect([after.readAt !== null, after.starred, after.folder]).toEqual([true, true, 'archive'])
    expect(await deps.store.messageLabelIds(mail.id)).toEqual([label.id])
    const refused = (await t('email.mail_update_many').handler(as('ben'), { messageIds: [mail.id], read: false })) as {
      updated: string[]
    }
    expect(refused.updated).toEqual([])
    await expect(t('email.mail_update_many').handler(as('ana'), { messageIds: [mail.id] })).rejects.toThrow()
  })

  it('drafts a signature from the org chart, the company and the mailbox address (wish 3a7f2bbe)', async () => {
    const { t, ana } = await setup()
    const out = (await t('email.signature_generate').handler(as('ana'), { mailboxId: ana.id })) as { signature: string }
    expect(out.signature).toBe(`-- \nAna Muster\nHead of Sales · Acme GmbH\n${ana.address}`)
    const noBox = (await t('email.signature_generate').handler(as('ana'), {})) as { signature: string }
    expect(noBox.signature).toBe('-- \nAna Muster\nHead of Sales · Acme GmbH')
    await expect(t('email.signature_generate').handler(as('ben'), { mailboxId: ana.id })).rejects.toMatchObject({ code: 'not_found' })
  })

  it('saves the caller’s signature for a mailbox they read (wish 333c71dd)', async () => {
    const { t, ana } = await setup()
    expect(await t('email.signature_get').handler(as('ana'), { mailboxId: ana.id })).toEqual({ text: null })
    const made = (await t('email.signature_generate').handler(as('ana'), { mailboxId: ana.id })) as { text: string }
    await t('email.signature_set').handler(as('ana'), { mailboxId: ana.id, text: made.text })
    expect(await t('email.signature_get').handler(as('ana'), { mailboxId: ana.id })).toEqual({ text: `Ana Muster\nHead of Sales · Acme GmbH\n${ana.address}` })
    await expect(t('email.signature_set').handler(as('ben'), { mailboxId: ana.id, text: 'x' })).rejects.toMatchObject({ code: 'not_found' })
    await t('email.signature_set').handler(as('ana'), { mailboxId: ana.id, text: '' })
    expect(await t('email.signature_get').handler(as('ana'), { mailboxId: ana.id })).toEqual({ text: null })
  })

  it('prints a thread only for someone who reads its mailbox (wish cd8d6a31)', async () => {
    const { t, mail } = await setup()
    // No browser is reached for a stranger; the owner of the company is one here too.
    for (const id of ['ben', 'olga'])
      await expect(t('email.thread_export_pdf').handler(as(id), { messageId: mail.id })).rejects.toMatchObject({ code: 'not_found' })
    await expect(t('email.thread_export_pdf').handler(as('ana'), { messageId: mail.id })).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('deletes mails for good, but only from Trash', async () => {
    const { t, deps, mail } = await setup()
    const notTrash = (await t('email.mail_delete_forever').handler(as('ana'), { messageIds: [mail.id] })) as {
      deleted: string[]
      errors: { messageId: string }[]
    }
    expect(notTrash.deleted).toEqual([])
    expect(notTrash.errors.map((e) => e.messageId)).toEqual([mail.id])
    await t('email.mail_move').handler(as('ana'), { messageId: mail.id, folder: 'trash' })
    const stranger = (await t('email.mail_delete_forever').handler(as('ben'), { messageIds: [mail.id] })) as { deleted: string[] }
    expect(stranger.deleted).toEqual([])
    const out = (await t('email.mail_delete_forever').handler(as('ana'), { messageIds: [mail.id] })) as { deleted: string[] }
    expect(out.deleted).toEqual([mail.id])
    expect(await deps.store.getMessage(mail.id)).toBeNull()
    expect(t('email.mail_delete_forever').approvalRisk).toBe('destructive')
  })

  it('never more than the caller: another member cannot touch the mail', async () => {
    const { t, mail } = await setup()
    await expect(t('email.mail_star').handler(as('ben'), { messageId: mail.id, starred: true })).rejects.toMatchObject({ code: 'not_found' })
  })

  it('sends from a mailbox with a base64 attachment', async () => {
    const { t, ana, sent } = await setup()
    const out = (await t('email.mail_send').handler(as('ana'), {
      mailboxId: ana.id,
      to: 'mara@sender.example',
      subject: 'Report',
      body: 'Attached.',
      attachments: [{ filename: 'a.txt', contentType: 'text/plain', contentBase64: Buffer.from('hello').toString('base64') }],
    })) as { id: string; mailboxId: string }
    expect(out.mailboxId).toBe(ana.id)
    expect(sent).toHaveLength(1)
    expect(Buffer.from(sent[0]!.raw).toString()).toContain('a.txt')
  })

  it('refuses malformed base64', async () => {
    const { t, ana } = await setup()
    expect(
      t('email.mail_send').inputSchema.safeParse({
        mailboxId: ana.id,
        to: 'x@y.co',
        subject: 's',
        body: 'b',
        attachments: [{ filename: 'a', contentType: 'text/plain', contentBase64: '!!not base64' }],
      }).success,
    ).toBe(false)
  })
})

describe('mailbox administration', () => {
  it('admins assign, create shared, alias and disable — and receiving is synced', async () => {
    const { t, syncs } = await setup()
    const box = (await t('email.mailbox_assign').handler(as('adam'), { memberId: 'ben', localPart: 'ben', domainId: 'd-1' })) as { id: string; address: string }
    expect(box.address).toBe('ben@example.com')
    await t('email.mailbox_create_shared').handler(as('adam'), { groupId: 'g-dev', localPart: 'dev', domainId: 'd-1' })
    await t('email.mailbox_alias_add').handler(as('adam'), { mailboxId: box.id, localPart: 'b', domainId: 'd-1' })
    await t('email.mailbox_alias_remove').handler(as('adam'), { address: 'b@example.com' })
    const off = (await t('email.mailbox_set_disabled').handler(as('adam'), { mailboxId: box.id, disabled: true })) as { disabled: boolean }
    expect(off.disabled).toBe(true)
    expect(syncs()).toBe(5)
    const admin = (await t('email.mailbox_admin').handler(as('adam'), {})) as { mailboxes: unknown[] }
    expect(admin.mailboxes).toHaveLength(4)
  })

  it('admins change a mailbox’s address and delete a mailbox — and receiving is synced', async () => {
    const { t, syncs } = await setup()
    const box = (await t('email.mailbox_assign').handler(as('adam'), { memberId: 'ben', localPart: 'ben.typo', domainId: 'd-1' })) as { id: string }
    const changed = (await t('email.mailbox_set_address').handler(as('adam'), { mailboxId: box.id, localPart: 'ben', domainId: 'd-1' })) as { address: string }
    expect(changed.address).toBe('ben@example.com')
    expect(await t('email.mailbox_delete').handler(as('adam'), { mailboxId: box.id })).toEqual({ mailboxId: box.id, address: 'ben@example.com', messages: 0, deleted: true })
    expect(syncs()).toBe(3)
    await expect(t('email.mailbox_delete').handler(as('ana'), { mailboxId: box.id })).rejects.toMatchObject({ code: 'forbidden' })
  })

  it('a member cannot administer mailboxes', async () => {
    const { t } = await setup()
    await expect(t('email.mailbox_assign').handler(as('ana'), { memberId: 'ben', localPart: 'ben', domainId: 'd-1' })).rejects.toMatchObject({ code: 'forbidden' })
    await expect(t('email.mailbox_admin').handler(as('ana'), {})).rejects.toMatchObject({ code: 'forbidden' })
  })

  it('a shared address with one owner, a new owner, and a domain catch-all — all synced, shown in mailbox_admin', async () => {
    const { t, syncs } = await setup()
    const hello = (await t('email.mailbox_create_shared').handler(as('adam'), { ownerId: 'ana', localPart: 'hello', domainId: 'd-1' })) as {
      id: string
      ownerId: string | null
    }
    expect(hello.ownerId).toBe('ana')
    const moved = (await t('email.mailbox_set_owner').handler(as('adam'), { mailboxId: hello.id, memberId: 'ben' })) as { ownerId: string | null }
    expect(moved.ownerId).toBe('ben')
    expect(await t('email.domain_set_catch_all').handler(as('adam'), { domainId: 'd-1', mailboxId: hello.id })).toEqual({ domainId: 'd-1', mailboxId: hello.id })
    expect(syncs()).toBe(3)
    const admin = (await t('email.mailbox_admin').handler(as('adam'), {})) as { catchAlls: unknown[]; mailboxes: Array<{ id: string; ownerId: string | null }> }
    expect(admin.catchAlls).toEqual([{ domainId: 'd-1', mailboxId: hello.id }])
    expect(admin.mailboxes.find((b) => b.id === hello.id)?.ownerId).toBe('ben')
    expect(await t('email.domain_set_catch_all').handler(as('adam'), { domainId: 'd-1', mailboxId: null })).toEqual({ domainId: 'd-1', mailboxId: null })
    await expect(t('email.mailbox_create_shared').handler(as('adam'), { ownerId: 'ana', groupId: 'g-dev', localPart: 'x', domainId: 'd-1' })).rejects.toThrow()
    await expect(t('email.domain_set_catch_all').handler(as('ana'), { domainId: 'd-1', mailboxId: null })).rejects.toMatchObject({ code: 'forbidden' })
  })

  it('create_mine gives the caller (owner/admin) their own mailbox', async () => {
    const { t } = await setup()
    const box = (await t('email.mailbox_create_mine').handler(as('olga'), { localPart: 'olga', domainId: 'd-1' })) as { address: string }
    expect(box.address).toBe('olga@example.com')
  })

  it('cancels a queued mail', async () => {
    const { t, cancelled } = await setup()
    await t('email.log_cancel').handler(as('adam'), { id: '22222222-2222-4222-8222-222222222222' })
    expect(cancelled).toEqual(['22222222-2222-4222-8222-222222222222'])
  })
})

describe('email.draft_*', () => {
  it('creates, lists, reads, changes, sends and deletes a draft as the calling person', async () => {
    const { t, ana, sent, mail } = await setup()
    const run = (name: string, input: unknown, who = 'ana') => t(name).handler(as(who), input) as Promise<Record<string, unknown>>
    const made = await run('email.draft_create', {
      mailboxId: ana.id,
      mode: 'reply',
      parentId: mail.id,
      to: 'mara@sen',
      body: 'Yes',
      attachments: [{ filename: 'n.txt', contentType: 'text/plain', contentBase64: 'aGk=' }],
    })
    expect(made).toMatchObject({ version: 1, preparedByAi: false, attachments: [{ filename: 'n.txt', sizeBytes: 2 }] })
    const draftId = made.id as string
    expect(await run('email.draft_list', { mailboxId: ana.id })).toMatchObject({ drafts: [{ id: draftId, hasAttachments: true }] })
    await expect(run('email.draft_read', { draftId }, 'olga')).rejects.toMatchObject({ code: 'not_found' })
    const changed = await run('email.draft_update', { draftId, version: 1, to: 'mara@sender.example' })
    expect(changed).toMatchObject({ version: 2, body: 'Yes' })
    await expect(run('email.draft_update', { draftId, version: 1, body: 'x' })).rejects.toMatchObject({ code: 'conflict' })
    expect(sent).toEqual([])
    expect(await run('email.draft_send', { draftId, version: 2 })).toMatchObject({ threadId: mail.threadId })
    expect(sent).toHaveLength(1)
    const other = await run('email.draft_create', { mailboxId: ana.id, body: 'x' })
    await run('email.draft_delete', { draftId: other.id, version: 1 })
    expect(await run('email.draft_list', { mailboxId: ana.id })).toEqual({ drafts: [] })
  })
})

describe('email.reply_suggestion_*', () => {
  it('uses (into Drafts) or dismisses the AI’s suggested reply, which email.mail_read shows on its mail', async () => {
    const { t, ana, mail, drafts } = await setup()
    const run = (name: string, input: unknown, who = 'ana') => t(name).handler(as(who), input) as Promise<Record<string, unknown>>
    const at = new Date('2026-11-12T09:00:00Z')
    const suggestion = (id: string) => ({
      id,
      mailboxId: ana.id,
      mode: 'reply' as const,
      parentId: mail.id,
      to: 'mara@sender.example',
      cc: '',
      bcc: '',
      subject: 'Re: Hello',
      body: 'Yes.',
      origin: 'ai' as const,
      suggested: true,
      version: 1,
      sendingAt: null,
      createdBy: null,
      updatedBy: null,
      createdAt: at,
      updatedAt: at,
    })
    await drafts.insert(suggestion('22222222-2222-4222-8222-222222222222'), [])
    expect(await run('email.draft_list', { mailboxId: ana.id })).toEqual({ drafts: [] })
    expect(await run('email.mail_read', { messageId: mail.id })).toMatchObject({
      messages: [{ preparedReplyDraftId: '22222222-2222-4222-8222-222222222222', preparedReplyIsSuggestion: true }],
    })
    await expect(run('email.reply_suggestion_use', { draftId: '22222222-2222-4222-8222-222222222222', version: 1 }, 'olga')).rejects.toMatchObject({ code: 'not_found' })
    expect(await run('email.reply_suggestion_use', { draftId: '22222222-2222-4222-8222-222222222222', version: 1 })).toMatchObject({
      suggestion: false,
      preparedByAi: true,
      version: 2,
      body: 'Yes.',
    })
    expect(await run('email.draft_list', { mailboxId: ana.id })).toMatchObject({ drafts: [{ id: '22222222-2222-4222-8222-222222222222' }] })
    await drafts.insert(suggestion('33333333-3333-4333-8333-333333333333'), [])
    expect(await run('email.reply_suggestion_dismiss', { draftId: '33333333-3333-4333-8333-333333333333', version: 1 })).toEqual({
      draftId: '33333333-3333-4333-8333-333333333333',
      dismissed: true,
    })
    expect(await drafts.get('33333333-3333-4333-8333-333333333333')).toBeNull()
  })
})
