import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { StoredMail } from './ingest'
import { InMemoryEventSink } from '$lib/kernel/events'
import { assignPersonalMailbox, createSharedMailbox } from './service'
import { fixture, message } from './test-fixtures'

const h = vi.hoisted(() => ({ deps: null as unknown, sink: null as unknown, queued: null as { payer: string } | null, outcome: 'kept', triage: vi.fn(), push: vi.fn() }))
vi.mock('./live', () => ({ inboxDeps: async () => h.deps }))
vi.mock('./spam', () => ({ EMAIL_MAIL_SPAM_JOB: 'email_mail_spam', queueSpamSort: async () => h.queued }))
vi.mock('./spam-live', () => ({ sortArrivedMail: async () => h.outcome }))
vi.mock('./triage-live', () => ({ queueMailTriage: h.triage }))
vi.mock('./new-mail-notice-live', () => ({ pushNewMail: h.push }))
vi.mock('$lib/server/boot', () => ({ appKernel: async () => ({ eventSink: h.sink }) }))
vi.mock('$lib/server/job-queue/enqueue', () => ({ enqueueUserJob: vi.fn() }))
vi.mock('$lib/server/job-queue/drain', () => ({ drainUserJobQueue: vi.fn(async () => {}) }))
vi.mock('$lib/server/llm/company-provider', () => ({ companyOwnerId: async () => 'olga' }))

const { mailArrived, processMailSpamJob } = await import('./arrival-live')

let sink: InMemoryEventSink
let f: ReturnType<typeof fixture>

beforeEach(() => {
  f = fixture()
  sink = new InMemoryEventSink()
  Object.assign(h, { deps: f.deps, sink, queued: null, outcome: 'kept' })
  h.triage.mockReset().mockResolvedValue(undefined)
  h.push.mockReset().mockResolvedValue(undefined)
})

const shared = () => createSharedMailbox(f.deps, 'olga', { groupId: 'g-sales', localPart: 'sales', domainId: 'd-1' })
const personal = () => assignPersonalMailbox(f.deps, 'olga', { memberId: 'ana', localPart: 'ana.lind', domainId: 'd-1' })
async function receive(mailboxId: string, folder: 'inbox' | 'spam' = 'inbox'): Promise<StoredMail> {
  const row = message(mailboxId, { folder })
  await f.store.insertMessage(row)
  return { messageId: row.id, mailbox: (await f.store.getMailbox(mailboxId))!, folder, calendarPart: false, trustedSender: false }
}
const told = () => sink.events.map((e) => ({ type: e.type, source: e.source, payload: e.payload }))

describe('email.shared_mail_received', () => {
  it('a shared mailbox without a spam sort: told at arrival, ids only', async () => {
    const box = await shared()
    const mail = await receive(box.id)
    await mailArrived(mail)
    expect(told()).toEqual([
      { type: 'email.shared_mail_received', source: 'urn:eigenenterprise:module:email', payload: { messageId: mail.messageId, threadId: 't-1', mailboxId: box.id } },
    ])
  })

  it('a mail waiting for its spam sort is told only once the sort kept it', async () => {
    h.queued = { payer: 'olga' }
    const mail = await receive((await shared()).id)
    await mailArrived(mail)
    expect(told()).toEqual([])
    await processMailSpamJob({ userId: 'olga', payload: { messageId: mail.messageId } })
    expect(told()).toHaveLength(1)
  })

  it('a mail sorted as spam, or already in Spam at arrival, is never told', async () => {
    const box = await shared()
    h.outcome = 'spam'
    await processMailSpamJob({ userId: 'olga', payload: { messageId: (await receive(box.id)).messageId } })
    await mailArrived(await receive(box.id, 'spam'))
    expect(told()).toEqual([])
  })

  it('a personal mailbox never tells, at arrival or after its sort', async () => {
    const mail = await receive((await personal()).id)
    await mailArrived(mail)
    await processMailSpamJob({ userId: 'olga', payload: { messageId: mail.messageId } })
    expect(told()).toEqual([])
    expect(h.push).toHaveBeenCalledTimes(2)
  })

  it('a failed emit loses neither the push nor the reading ahead, and is reported', async () => {
    h.sink = { emit: async () => Promise.reject(new Error('no events table')) }
    const mail = await receive((await shared()).id)
    await expect(mailArrived(mail)).rejects.toThrow('no events table')
    expect(h.push).toHaveBeenCalledTimes(1)
    expect(h.triage).toHaveBeenCalledTimes(1)
  })
})
