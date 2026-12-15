import { describe, expect, it } from 'vitest'
import type { AddressRow, MailboxRow, MessageRow } from './store'
import { memoryInteractions } from '../../../../../contracts/sdk/official/test-kernel'
import { loadMailSides, MAIL_LEDGER_BATCH, mailInteraction, mailMetaOf, mailReporter, reportingInboxStore, type MailLedger } from './interactions'
import { memoryInboxStore } from './memory-store'
import { message } from './test-fixtures'

/**
 * The inbox's reports to the interaction ledger: structure decides the direction, Spam is no
 * interaction, a shared mailbox has no member, Bcc and content never leave the inbox, a deleted
 * mailbox withdraws its mail, the backfill walks every mailbox once.
 */

const at = new Date('2026-12-01T09:00:00Z')

function mailbox(id: string, kind: 'personal' | 'shared', ownerUserId: string | null): MailboxRow {
  return {
    id,
    kind,
    ownerUserId,
    groupId: kind === 'shared' ? 'g-sales' : null,
    displayName: null,
    disabledAt: null,
    aiTriage: false,
    aiReplies: false,
    aiSpam: false,
    createdBy: 'olga',
    createdAt: at,
    updatedAt: at,
  }
}

const address = (addr: string, mailboxId: string, primary: boolean): AddressRow => ({
  address: addr,
  mailboxId,
  domainId: 'd-1',
  primary,
  createdBy: 'olga',
  createdAt: at,
})

async function setup() {
  const store = memoryInboxStore()
  await store.insertMailbox(mailbox('mb-ana', 'personal', 'ana'), address('ana@kindred.test', 'mb-ana', true))
  await store.insertAddress(address('hello.ana@kindred.test', 'mb-ana', false))
  await store.insertMailbox(mailbox('mb-ben', 'personal', 'ben'), address('ben@kindred.test', 'mb-ben', true))
  await store.insertMailbox(mailbox('mb-info', 'shared', null), address('info@kindred.test', 'mb-info', true))
  const host = memoryInteractions()
  const ledger: MailLedger = {
    report: (reports, options) => host.report('email', reports, options),
    withdraw: (ids) => host.withdraw('email', ids),
    isOptedOut: (userId) => host.isOptedOut(userId),
  }
  // Ben's own account address is a private one: still the company's side.
  const memberAddresses = async () => ['ana@kindred.test', 'Ben.Private@Home.test']
  const reporter = mailReporter({ store, memberAddresses, ledger })
  const sides = await loadMailSides(store, memberAddresses)
  return { store, host, reporter, sides }
}

const mail = (mailboxId: string, over: Partial<MessageRow> = {}) =>
  message(mailboxId, {
    id: `00000000-0000-4000-8000-${Math.random().toString(16).slice(2, 14).padEnd(12, '0')}`,
    messageId: 'm1@acme.test',
    from: { name: 'Bob', address: 'Bob@Acme.test' },
    to: [{ name: null, address: 'ana@kindred.test' }],
    receivedAt: at,
    ...over,
  })

describe('mailInteraction', () => {
  it('received mail in a personal mailbox: inbound, the member, the mailbox as channel, the Message-ID as exchange — no content', async () => {
    const { sides } = await setup()
    const report = mailInteraction(mailMetaOf(mail('mb-ana', { cc: [{ name: null, address: 'carl@acme.test' }] })), sides)
    expect(report).toEqual({
      sourceKind: 'mail',
      sourceId: expect.any(String),
      occurredAt: at,
      direction: 'inbound',
      memberUserId: 'ana',
      via: 'ana@kindred.test',
      exchangeId: 'm1@acme.test',
      participants: [
        { address: 'bob@acme.test', role: 'from' },
        { address: 'ana@kindred.test', role: 'to' },
        { address: 'carl@acme.test', role: 'cc' },
      ],
    })
    expect(JSON.stringify(report)).not.toMatch(/Hello|Hi Ana/)
  })

  it('sent from the mailbox (or an alias of it): outbound; Bcc never leaves the inbox', async () => {
    const { sides } = await setup()
    const sent = mail('mb-ana', {
      folder: 'sent',
      from: { name: 'Ana', address: 'hello.ana@kindred.test' },
      to: [{ name: null, address: 'bob@acme.test' }],
      bcc: [{ name: null, address: 'secret@acme.test' }],
    })
    const report = mailInteraction(mailMetaOf(sent), sides)!
    expect(report.direction).toBe('outbound')
    expect(report.participants.map((p) => p.address)).toEqual(['hello.ana@kindred.test', 'bob@acme.test'])
  })

  it('between colleagues only (mailbox addresses or their own accounts): internal', async () => {
    const { sides } = await setup()
    const report = mailInteraction(
      mailMetaOf(mail('mb-ana', { from: { name: 'Ben', address: 'ben.private@home.test' }, to: [{ name: null, address: 'ana@kindred.test' }], cc: [{ name: null, address: 'info@kindred.test' }] })),
      sides,
    )!
    expect(report.direction).toBe('internal')
  })

  it('a shared mailbox is the company’s: no member, its address is the channel', async () => {
    const { sides } = await setup()
    const report = mailInteraction(mailMetaOf(mail('mb-info', { to: [{ name: null, address: 'info@kindred.test' }] })), sides)!
    expect(report).toMatchObject({ memberUserId: null, via: 'info@kindred.test', direction: 'inbound' })
  })

  it('Spam is no interaction; an address that is none is left out; a mail with no one identifiable is not reported', async () => {
    const { sides } = await setup()
    expect(mailInteraction(mailMetaOf(mail('mb-ana', { folder: 'spam' })), sides)).toBeNull()
    const odd = mailInteraction(mailMetaOf(mail('mb-ana', { to: [{ name: null, address: 'undisclosed-recipients:;' }, { name: null, address: 'ana@kindred.test' }] })), sides)!
    expect(odd.participants.map((p) => p.address)).toEqual(['bob@acme.test', 'ana@kindred.test'])
    expect(mailInteraction(mailMetaOf(mail('mb-ana', { from: { name: null, address: 'MAILER-DAEMON' }, to: [] })), sides)).toBeNull()
    expect(() => mailInteraction(mailMetaOf(mail('mb-gone')), sides)).toThrow(/does not exist/)
  })
})

describe('reportingInboxStore', () => {
  it('reports newly stored mail (not an SNS retry’s duplicate), withdraws on a move to Spam and reports it again on "Not spam"', async () => {
    const { store, host, reporter } = await setup()
    const wrapped = reportingInboxStore(store, reporter)
    const row = mail('mb-ana', { sesMessageId: 'ses-a' })
    expect(await wrapped.insertReceived(row, [])).toEqual({ stored: true })
    expect(await wrapped.insertReceived({ ...row, id: `${row.id.slice(0, -1)}f` }, [])).toEqual({ stored: false })
    expect([...host.rows.values()].map((r) => r.sourceId)).toEqual([row.id])
    await wrapped.updateMessage(row.id, { readAt: at })
    expect(host.recorded).toHaveLength(1)
    await wrapped.updateMessage(row.id, { folder: 'spam' })
    expect(host.rows.size).toBe(0)
    await wrapped.updateMessage(row.id, { folder: 'inbox' })
    expect(host.rows.size).toBe(1)
    await wrapped.updateMessage(row.id, { folder: 'trash' })
    expect(host.rows.size).toBe(1)
  })

  it('withdraws every mail of a mailbox deleted for good', async () => {
    const { store, host, reporter } = await setup()
    const wrapped = reportingInboxStore(store, reporter)
    for (const ses of ['s1', 's2', 's3']) await wrapped.insertReceived(mail('mb-ben', { sesMessageId: ses, to: [{ name: null, address: 'ben@kindred.test' }] }), [])
    await wrapped.insertReceived(mail('mb-ana', { sesMessageId: 's4' }), [])
    expect(host.rows.size).toBe(4)
    await wrapped.deleteMailbox('mb-ben')
    expect([...host.rows.values()].map((r) => r.memberUserId)).toEqual(['ana'])
  })

  it('never undoes the mail when the ledger fails: it logs ids (no addresses) and the backfill repairs it', async () => {
    const { store } = await setup()
    const logged: Array<{ message: string; fields: Record<string, unknown> }> = []
    const failing = {
      reportMail: async () => {
        throw new Error('ledger down')
      },
      withdrawMail: async () => {},
    }
    const wrapped = reportingInboxStore(store, failing, (message, fields) => void logged.push({ message, fields }))
    const row = mail('mb-ana', { sesMessageId: 'ses-x' })
    expect(await wrapped.insertReceived(row, [])).toEqual({ stored: true })
    expect(await store.getMessage(row.id)).not.toBeNull()
    expect(logged).toEqual([
      { message: expect.stringContaining('interactions.backfill repairs it'), fields: { messageIds: [row.id], count: 1, error: 'ledger down' } },
    ])
    expect(JSON.stringify(logged)).not.toMatch(/acme\.test|kindred\.test/)
  })
})

describe('mail backfill', () => {
  it('reports every mailbox’s mail once, idempotently, without waking anyone (no interactions.recorded); Spam stays out', async () => {
    const { store, host, reporter } = await setup()
    await store.insertMessage(mail('mb-ana'))
    await store.insertMessage(mail('mb-ana', { folder: 'spam' }))
    await store.insertMessage(mail('mb-info', { to: [{ name: null, address: 'info@kindred.test' }] }))
    expect(await reporter.backfill({ memberUserId: null })).toEqual({ mail: 2 })
    expect(await reporter.backfill({ memberUserId: null })).toEqual({ mail: 2 })
    expect(host.rows.size).toBe(2)
    expect(host.recorded).toEqual([])
  })

  it('pages through a large mailbox', async () => {
    const { store, host, reporter } = await setup()
    for (let i = 0; i < MAIL_LEDGER_BATCH + 3; i++) await store.insertMessage(mail('mb-ben', { id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}` }))
    expect(await reporter.backfill({ memberUserId: null })).toEqual({ mail: MAIL_LEDGER_BATCH + 3 })
    expect(host.rows.size).toBe(MAIL_LEDGER_BATCH + 3)
  })

  it('a member’s own run reads only their personal mailbox; an opted-out member’s mailbox is not read', async () => {
    const { store, host, reporter } = await setup()
    await store.insertMessage(mail('mb-ana'))
    await store.insertMessage(mail('mb-ben', { to: [{ name: null, address: 'ben@kindred.test' }] }))
    await store.insertMessage(mail('mb-info', { to: [{ name: null, address: 'info@kindred.test' }] }))
    expect(await reporter.backfill({ memberUserId: 'ben' })).toEqual({ mail: 1 })
    expect([...host.rows.values()].map((r) => r.memberUserId)).toEqual(['ben'])
    host.optOut('ana')
    expect(await reporter.backfill({ memberUserId: null })).toEqual({ mail: 2 })
    expect([...host.rows.values()].map((r) => r.memberUserId).sort()).toEqual(['ben', null].sort())
  })
})
