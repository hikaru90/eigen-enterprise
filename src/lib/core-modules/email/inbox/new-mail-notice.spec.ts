import type { NewMailPush } from './new-mail-notice'
import type { StoredMail } from './ingest'
import { describe, expect, it } from 'vitest'
import { mailBellItems, notifyNewMail } from './new-mail-notice'
import { assignPersonalMailbox, createSharedMailbox } from './service'
import { fixture, message } from './test-fixtures'

/** Wish 30d8194f: a new mail in a mailbox's Inbox notifies the people who read it. */
async function setup(opts: { off?: string[] } = {}) {
  const f = fixture()
  const ana = await assignPersonalMailbox(f.deps, 'olga', { memberId: 'ana', localPart: 'ana.lind', domainId: 'd-1' })
  const sales = await createSharedMailbox(f.deps, 'olga', { groupId: 'g-sales', localPart: 'sales', domainId: 'd-1' })
  const pushes: Array<{ userId: string; payload: NewMailPush }> = []
  const own: Record<string, string[]> = { ana: ['ana@home.example', 'ana.lind@example.com', 'sales@example.com'], sam: ['sam@home.example', 'sales@example.com'] }
  const deps = {
    inbox: f.deps,
    wanting: async (ids: readonly string[]) => ids.filter((id) => !(opts.off ?? []).includes(id)),
    ownAddresses: async (id: string) => new Set(own[id] ?? []),
    push: async (userId: string, payload: NewMailPush) => {
      pushes.push({ userId, payload })
    },
    log: () => {},
  }
  async function receive(mailboxId: string, over: Parameters<typeof message>[1] = {}): Promise<StoredMail> {
    const row = message(mailboxId, over)
    await f.store.insertMessage(row)
    return { messageId: row.id, mailbox: (await f.store.getMailbox(mailboxId))!, folder: row.folder, calendarPart: false }
  }
  return { f, ana, sales, deps, pushes, receive }
}

describe('new-mail notifications', () => {
  it('pushes sender and subject to the mailbox holder, opening the mail', async () => {
    const s = await setup()
    const mail = await s.receive(s.ana.id, { subject: 'Quarterly numbers' })
    await notifyNewMail(s.deps, mail, '(no subject)')
    expect(s.pushes).toEqual([
      {
        userId: 'ana',
        payload: { title: 'Mara Voss', body: 'Quarterly numbers', url: `/m/email/inbox?box=${s.ana.id}&m=${mail.messageId}`, tag: `mail:${mail.messageId}` },
      },
    ])
  })

  it('tells every member of a group mailbox', async () => {
    const s = await setup()
    await notifyNewMail(s.deps, await s.receive(s.sales.id), '(no subject)')
    expect(s.pushes.map((p) => p.userId).sort()).toEqual(['ana', 'sam'])
  })

  it('tells no one about Spam', async () => {
    const s = await setup()
    await notifyNewMail(s.deps, await s.receive(s.ana.id, { folder: 'spam' }), '(no subject)')
    expect(s.pushes).toEqual([])
  })

  it('does not tell the person who sent it', async () => {
    const s = await setup()
    await notifyNewMail(s.deps, await s.receive(s.sales.id, { from: { name: 'Ana', address: 'Ana.Lind@example.com' } }), '(no subject)')
    expect(s.pushes.map((p) => p.userId)).toEqual(['sam'])
  })

  it('leaves out whoever switched new-mail notifications off', async () => {
    const s = await setup({ off: ['sam'] })
    await notifyNewMail(s.deps, await s.receive(s.sales.id), '(no subject)')
    expect(s.pushes.map((p) => p.userId)).toEqual(['ana'])
  })

  it('a failed push to one person does not keep the others from theirs', async () => {
    const s = await setup()
    const failing = { ...s.deps, push: async (userId: string, payload: NewMailPush) => (userId === 'ana' ? Promise.reject(new Error('gone')) : s.deps.push(userId, payload)) }
    await notifyNewMail(failing, await s.receive(s.sales.id), '(no subject)')
    expect(s.pushes.map((p) => p.userId)).toEqual(['sam'])
  })

  it('names a mail without subject', async () => {
    const s = await setup()
    await notifyNewMail(s.deps, await s.receive(s.ana.id, { subject: '  ' }), '(no subject)')
    expect(s.pushes[0]!.payload.body).toBe('(no subject)')
  })
})

describe('the bell’s mail', () => {
  const now = new Date('2026-11-12T09:00:00Z')

  it('lists unread Inbox mail of the last days, not read, old, spam or own mail', async () => {
    const s = await setup()
    const fresh = await s.receive(s.ana.id, { subject: 'Fresh' })
    await s.receive(s.ana.id, { subject: 'Read', readAt: new Date('2026-11-12T08:30:00Z') })
    await s.receive(s.ana.id, { subject: 'Old', receivedAt: new Date('2026-11-01T08:00:00Z') })
    await s.receive(s.ana.id, { subject: 'Spam', folder: 'spam' })
    await s.receive(s.ana.id, { subject: 'Mine', from: { name: null, address: 'ana@home.example' } })
    const items = await mailBellItems(s.deps, 'ana', now, '(no subject)')
    expect(items).toEqual([
      { key: `mail:${fresh.messageId}`, kind: 'mail', title: 'Mara Voss', detail: 'Fresh', href: `/m/email/inbox?box=${s.ana.id}&m=${fresh.messageId}`, at: '2026-11-12T08:00:00.000Z' },
    ])
  })

  it('is empty for a person who switched new-mail notifications off', async () => {
    const s = await setup({ off: ['ana'] })
    await s.receive(s.ana.id)
    expect(await mailBellItems(s.deps, 'ana', now, '(no subject)')).toEqual([])
  })
})
