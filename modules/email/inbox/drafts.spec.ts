import type { MailboxSendInput } from '../owlery/service'
import { simpleParser } from 'mailparser'
import { describe, expect, it } from 'vitest'
import { sendDraft } from './draft-send'
import { createDraft, deleteDraft, getDraft, listDrafts, updateDraft, type CreateDraftInput } from './drafts'
import { fakeRawMailSource } from './raw-source'
import { BUCKET } from './receipt-fixtures'
import { composeSaved, type SendDeps } from './send'
import { assignPersonalMailbox, createSharedMailbox, listFolder } from './service'
import { fixture, message } from './test-fixtures'

/** Mail drafts: who sees them, what they keep, no silent overwriting, sending removes them. */

async function setup() {
  const f = fixture()
  const ana = await assignPersonalMailbox(f.deps, 'olga', { memberId: 'ana', localPart: 'ana.lind', domainId: 'd-1' })
  const sales = await createSharedMailbox(f.deps, 'olga', { groupId: 'g-sales', localPart: 'sales', domainId: 'd-1' })
  const sent: MailboxSendInput[] = []
  let gate: Promise<void> | null = null
  let fail: Error | null = null
  const send: SendDeps = {
    inbox: f.deps,
    transport: {
      sendMailboxMail: async (input) => {
        await gate
        if (fail) throw fail
        sent.push(input)
        return { sesMessageId: `ses-out-${sent.length}` }
      },
    },
    raw: fakeRawMailSource(),
    bucket: async () => BUCKET,
  }
  return { ...f, ana, sales, sent, send, failWith: (e: Error | null) => (fail = e), holdSends: (p: Promise<void>) => (gate = p) }
}

const note = { filename: 'note.txt', contentType: 'text/plain', bytes: new TextEncoder().encode('hello') }
const start = (mailboxId: string, over: Partial<CreateDraftInput> = {}): CreateDraftInput => ({
  mailboxId,
  mode: 'new',
  parentId: null,
  fields: { to: 'mara@sen', cc: 'c@x.co', bcc: 'b@x.co', subject: 'Offer', body: 'Hi Mara' },
  uploads: [],
  ...over,
})
const change = { uploads: [], removeAttachmentIds: [] }

describe('drafts: visibility is the mailbox’s', () => {
  it('a personal mailbox’s drafts exist for its member only, a shared one’s for its readers', async () => {
    const { deps, ana, sales } = await setup()
    const mine = await createDraft(deps, 'ana', start(ana.id))
    for (const who of ['olga', 'adam', 'ben', 'sam', 'nobody']) {
      await expect(getDraft(deps, who, mine.id)).rejects.toMatchObject({ code: 'not_found' })
      await expect(listDrafts(deps, who, ana.id)).rejects.toMatchObject({ code: 'not_found' })
      await expect(createDraft(deps, who, start(ana.id))).rejects.toMatchObject({ code: 'not_found' })
      await expect(updateDraft(deps, who, { draftId: mine.id, version: 1, fields: { body: 'x' }, ...change })).rejects.toMatchObject({ code: 'not_found' })
      await expect(deleteDraft(deps, who, { draftId: mine.id, version: 1 })).rejects.toMatchObject({ code: 'not_found' })
    }
    const shared = await createDraft(deps, 'ana', start(sales.id))
    expect((await getDraft(deps, 'sam', shared.id)).body).toBe('Hi Mara')
    await expect(getDraft(deps, 'ben', shared.id)).rejects.toMatchObject({ code: 'not_found' })
  })

  it('can’t be moved into, or answer a mail of, a mailbox the person doesn’t read', async () => {
    const { deps, store, ana, sales } = await setup()
    await store.insertMessage(message(ana.id, { id: 'p-ana' }))
    await expect(createDraft(deps, 'sam', start(sales.id, { mode: 'reply', parentId: 'p-ana' }))).rejects.toMatchObject({ code: 'not_found' })
    const d = await createDraft(deps, 'sam', start(sales.id))
    await expect(updateDraft(deps, 'sam', { draftId: d.id, version: 1, mailboxId: ana.id, fields: {}, ...change })).rejects.toMatchObject({ code: 'not_found' })
  })
})

describe('drafts: what they keep', () => {
  it('keeps every field as typed (an unfinished address too), the files and the sender', async () => {
    const { deps, ana, sales } = await setup()
    const d = await createDraft(deps, 'ana', start(ana.id, { uploads: [note] }))
    const next = await updateDraft(deps, 'ana', { draftId: d.id, version: 1, mailboxId: sales.id, fields: { to: 'mara@sender.example' }, uploads: [{ ...note, filename: 'two.txt' }], removeAttachmentIds: [] })
    expect(next).toMatchObject({ version: 2, mailboxId: sales.id, to: 'mara@sender.example', cc: 'c@x.co', bcc: 'b@x.co', subject: 'Offer' })
    expect(next.attachments.map((a) => a.filename)).toEqual(['note.txt', 'two.txt'])
    const { compose } = await composeSaved(deps, 'ana', { draftId: d.id, mailboxId: ana.id })
    expect(compose).toMatchObject({ mode: 'new', fromMailboxId: sales.id, bcc: 'b@x.co', body: 'Hi Mara', saved: { version: 2, gone: false } })
    const fewer = await updateDraft(deps, 'ana', { draftId: d.id, version: 2, fields: {}, uploads: [], removeAttachmentIds: [next.attachments[0]!.id] })
    expect(fewer.attachments.map((a) => a.filename)).toEqual(['two.txt'])
  })

  it('refuses more files than a mail carries', async () => {
    const { deps, ana } = await setup()
    const big = { ...note, bytes: new Uint8Array(20 * 1024 * 1024) }
    const d = await createDraft(deps, 'ana', start(ana.id, { uploads: [big] }))
    await expect(updateDraft(deps, 'ana', { draftId: d.id, version: 1, fields: {}, uploads: [big], removeAttachmentIds: [] })).rejects.toMatchObject({ code: 'invalid' })
    expect((await getDraft(deps, 'ana', d.id)).version).toBe(1)
  })
})

describe('drafts: two tabs', () => {
  it('a save, a delete or a send from an older copy is refused and changes nothing', async () => {
    const { deps, send, sent, ana } = await setup()
    const d = await createDraft(deps, 'ana', start(ana.id))
    await updateDraft(deps, 'ana', { draftId: d.id, version: 1, fields: { body: 'tab one' }, ...change })
    await expect(updateDraft(deps, 'ana', { draftId: d.id, version: 1, fields: { body: 'tab two' }, ...change })).rejects.toMatchObject({ code: 'conflict' })
    await expect(deleteDraft(deps, 'ana', { draftId: d.id, version: 1 })).rejects.toMatchObject({ code: 'conflict' })
    await expect(sendDraft(send, 'ana', { draftId: d.id, version: 1 })).rejects.toMatchObject({ code: 'conflict' })
    expect((await getDraft(deps, 'ana', d.id)).body).toBe('tab one')
    expect(sent).toEqual([])
  })

  it('keeping mine makes a second draft with the shared files', async () => {
    const { deps, ana } = await setup()
    const d = await createDraft(deps, 'ana', start(ana.id, { uploads: [note] }))
    const mine = await createDraft(deps, 'ana', start(ana.id, { fields: { body: 'mine' }, copyAttachments: { draftId: d.id, ids: [d.attachments[0]!.id] } }))
    expect(mine.attachments.map((a) => a.filename)).toEqual(['note.txt'])
    expect(await listDrafts(deps, 'ana', ana.id)).toHaveLength(2)
  })

  it('a draft that is gone, or someone else’s, opens as an empty form that says so', async () => {
    const { deps, ana, sales } = await setup()
    const d = await createDraft(deps, 'ana', start(ana.id))
    const foreign = await composeSaved(deps, 'sam', { draftId: d.id, mailboxId: sales.id })
    expect(foreign.compose).toMatchObject({ to: '', body: '', saved: { gone: true, attachments: [] } })
  })
})

describe('drafts: sending', () => {
  it('a reply stays in its thread, carries files and Bcc, and leaves Drafts', async () => {
    const { deps, send, sent, store, ana } = await setup()
    await store.insertMessage(message(ana.id, { id: 'p1', threadId: 'thread-1', messageId: 'abc@sender.example' }))
    const d = await createDraft(deps, 'ana', start(ana.id, { mode: 'reply', parentId: 'p1', fields: { to: 'mara@sender.example', bcc: 'b@x.co', subject: 'Re: Hello', body: 'Yes' }, uploads: [note] }))
    const out = await sendDraft(send, 'ana', { draftId: d.id, version: 1 })
    expect(out.threadId).toBe('thread-1')
    const mail = await simpleParser(Buffer.from(sent[0]!.raw))
    expect(mail.inReplyTo).toBe('<abc@sender.example>')
    expect(mail.attachments.map((a) => a.filename)).toEqual(['note.txt'])
    expect(sent[0]!.recipients.bcc).toEqual(['b@x.co'])
    expect(await listDrafts(deps, 'ana', ana.id)).toEqual([])
    expect(await listFolder(deps, 'ana', { mailboxId: ana.id, folder: 'sent' })).toHaveLength(1)
  })

  it('a refused send keeps the draft as it was, ready to change and send again', async () => {
    const { deps, send, sent, ana, failWith } = await setup()
    const d = await createDraft(deps, 'ana', start(ana.id))
    await expect(sendDraft(send, 'ana', { draftId: d.id, version: 1 })).rejects.toMatchObject({ code: 'invalid' })
    const ok = await updateDraft(deps, 'ana', { draftId: d.id, version: 1, fields: { to: 'mara@sender.example' }, ...change })
    failWith(new Error('SES is down'))
    await expect(sendDraft(send, 'ana', { draftId: d.id, version: ok.version })).rejects.toThrow('SES is down')
    failWith(null)
    await sendDraft(send, 'ana', { draftId: d.id, version: ok.version })
    expect(sent).toHaveLength(1)
  })

  it('two sends at once send one mail; the draft can’t be changed or deleted meanwhile', async () => {
    const { deps, send, sent, ana, holdSends } = await setup()
    const d = await createDraft(deps, 'ana', start(ana.id, { fields: { to: 'mara@sender.example', body: 'once' } }))
    let go = () => {}
    holdSends(new Promise((r) => (go = r)))
    const first = sendDraft(send, 'ana', { draftId: d.id, version: 1 })
    await new Promise((r) => setTimeout(r, 5))
    await expect(sendDraft(send, 'ana', { draftId: d.id, version: 1 })).rejects.toMatchObject({ code: 'conflict' })
    await expect(updateDraft(deps, 'ana', { draftId: d.id, version: 1, fields: { body: 'late' }, ...change })).rejects.toMatchObject({ code: 'conflict' })
    await expect(deleteDraft(deps, 'ana', { draftId: d.id, version: 1 })).rejects.toMatchObject({ code: 'conflict' })
    go()
    await first
    expect(sent).toHaveLength(1)
  })
})
