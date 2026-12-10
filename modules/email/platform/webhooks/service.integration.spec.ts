import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '$lib/server/db/context'
import { mailContactLists, mailContacts } from '$lib/server/db/email-contacts.schema'
import { mailJobs, mailWebhookOutbox } from '$lib/server/db/email.schema'
import { MailAnalyticsService } from '../analytics/service'
import { EmailStore } from '../store'
import { webhookSealKey } from './secret'
import { WebhookService } from './service'
import { DbWebhookStore, WEBHOOK_DISPATCH_JOB } from './store'

const hasDb = Boolean(process.env.DATABASE_URL)

/**
 * Webhooks and analytics on the test database (migrations 0271 + 0272): the triggers write the outbox only
 * while an endpoint is active, the drain turns it into calls and mail_jobs, a job delivers; the analytics SQL
 * counts the first entry of each status per message, by kind and sender. Runs when DATABASE_URL is set.
 */
describe.skipIf(!hasDb)('webhooks + analytics (test database)', () => {
  let db: AppDatabase
  let store: EmailStore
  let webhooks: WebhookService
  let analytics: MailAnalyticsService
  const fetchMock = vi.fn(async () => new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } }))
  const now = new Date()

  beforeAll(async () => {
    const { createScopedDrizzle, appSql } = await import('$lib/server/db')
    db = createScopedDrizzle(appSql)
  })

  async function wipe() {
    await db.execute('DELETE FROM mail_flow_log' as never)
    await db.execute('DELETE FROM mail_flow_enrollments' as never)
    await db.execute('DELETE FROM mail_flows' as never)
    await db.execute('DELETE FROM mail_contacts' as never)
    await db.execute('DELETE FROM mail_contact_lists' as never)
    await new EmailStore(db).clearAll()
  }

  beforeEach(async () => {
    await wipe()
    fetchMock.mockClear()
    store = new EmailStore(db)
    webhooks = new WebhookService({
      store: new DbWebhookStore(db),
      key: () => webhookSealKey('integration'),
      senderDomains: async () => (await store.listDomains()).map((d) => d.name),
      fetch: fetchMock as unknown as typeof fetch,
    })
    analytics = new MailAnalyticsService({ db })
  })

  afterAll(async () => {
    if (db) await wipe()
  })

  async function message(source: 'api' | 'flow', from = 'hello@kindred.test') {
    return store.insertMessage({ source, status: 'queued', fromAddress: from, toAddress: `${randomUUID()}@example.com`, subject: 'Hi', html: null, text: 'x', contentStored: false })
  }

  it('without an active endpoint the triggers write nothing', async () => {
    const m = await message('api')
    await store.addEvent(m.id, 'sent', null)
    expect(await db.select().from(mailWebhookOutbox)).toHaveLength(0)
  })

  it('a timeline entry reaches an endpoint signed, once per status, through mail_jobs', async () => {
    await webhooks.createEndpoint({ url: 'https://example.com/hook', eventTypes: [] }, 'u1')
    const m = await message('api')
    await store.addEvent(m.id, 'sent', null)
    await store.addEvent(m.id, 'sent', null) // the send path and SES both report "sent"
    await store.addEvent(m.id, 'delivered', null)
    expect(await db.select().from(mailWebhookOutbox)).toHaveLength(3)
    expect(await webhooks.drainOutbox()).toBe(2)
    expect(await db.select().from(mailWebhookOutbox)).toHaveLength(0)
    const calls = await webhooks.listCalls({ limit: 10 })
    expect(calls.map((c) => c.type).sort()).toEqual(['email.delivered', 'email.sent'])
    for (const job of await store.claimDueJobs(10)) {
      expect(job.kind).toBe(WEBHOOK_DISPATCH_JOB)
      expect(job.maxAttempts).toBe(6)
      await webhooks.processCall(job)
      await store.finishJob(job.id)
    }
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect((await webhooks.listCalls({ limit: 10 })).every((c) => c.status === 'delivered')).toBe(true)
  })

  it('contacts and domains: created, unsubscribed, verified, deleted', async () => {
    await webhooks.createEndpoint({ url: 'https://example.com/hook', eventTypes: [] }, 'u1')
    const [list] = await db.insert(mailContactLists).values({ name: 'News', createdBy: 'u1' }).returning()
    const [contact] = await db
      .insert(mailContacts)
      .values({ listId: list!.id, email: 'ada@example.com', status: 'subscribed', token: randomUUID() })
      .returning()
    const { eq } = await import('drizzle-orm')
    await db.update(mailContacts).set({ status: 'unsubscribed', unsubscribeReason: 'UNSUBSCRIBED' }).where(eq(mailContacts.id, contact!.id))
    await db.update(mailContacts).set({ updatedAt: new Date() }).where(eq(mailContacts.id, contact!.id)) // no meaningful change: no event
    await db.delete(mailContacts).where(eq(mailContacts.id, contact!.id))
    const d = await store.insertDomain({ name: 'kindred.test', region: 'eu-west-1', dkimSelector: 'ee', createdBy: 'u1' })
    await store.updateDomain(d.id, { status: 'SUCCESS' })
    await webhooks.drainOutbox()
    const types = (await webhooks.listCalls({ limit: 20 })).map((c) => c.type).sort()
    expect(types).toEqual(
      ['contact.created', 'contact.subscribed', 'contact.updated', 'contact.unsubscribed', 'contact.deleted', 'domain.created', 'domain.updated', 'domain.verified'].sort(),
    )
    const deleted = (await webhooks.listCalls({ limit: 20 })).find((c) => c.type === 'contact.deleted')!
    const full = await webhooks.getCall(deleted.id)
    expect(full!.payload).toMatchObject({ email: 'ada@example.com', listName: 'News' })
    expect(JSON.stringify(full!.payload)).not.toContain('token')
  })

  it('analytics count the first entry of each status per message, by kind and sender', async () => {
    const a = await message('api')
    const b = await message('flow', 'news@kindred.test')
    for (const [id, s] of [
      [a.id, 'sent'],
      [a.id, 'sent'],
      [a.id, 'delivered'],
      [a.id, 'opened'],
      [b.id, 'sent'],
      [b.id, 'bounced'],
    ] as const) {
      await store.addEvent(id, s, null, now)
    }
    const t = await analytics.timeSeries({ days: 7, kind: 'transactional' })
    expect(t.result).toHaveLength(8)
    expect(t.totalCounts).toEqual({ sent: 1, delivered: 1, opened: 1, clicked: 0, bounced: 0, complained: 0 })
    expect((await analytics.timeSeries({ days: 7, kind: 'marketing' })).totalCounts).toMatchObject({ sent: 1, bounced: 1 })
    expect((await analytics.timeSeries({ days: 30, sender: 'NEWS@kindred.test' })).totalCounts.sent).toBe(1)
    expect((await analytics.timeSeries({ days: 30, domain: 'kindred.test' })).totalCounts.sent).toBe(2)
    expect((await analytics.senders({ days: 30 })).map((s) => [s.sender, s.sent])).toEqual([
      ['hello@kindred.test', 1],
      ['news@kindred.test', 1],
    ])
    await store.recordReputation({ eventKey: 'k1', sesMessageId: 's1', kind: 'hard_bounce', recipients: 1, origin: 'flow', sender: 'news@kindred.test', ref: null, occurredAt: now })
    expect(await analytics.reputation({ kind: 'all' })).toMatchObject({ delivered: 1, hardBounced: 1, bounceRate: 100 })
    expect(await analytics.reputation({ kind: 'transactional' })).toMatchObject({ hardBounced: 0 })
  })

  it('the queue: offline until a tick, paused by an admin, failed jobs retried', async () => {
    expect((await analytics.status()).status).toBe('offline')
    await analytics.beat(4242)
    expect(await analytics.status()).toMatchObject({ status: 'running', lastTickPid: 4242 })
    await analytics.pause('u1')
    expect(await analytics.isPaused()).toBe(true)
    expect((await analytics.status()).status).toBe('paused')
    await analytics.resume()
    expect(await analytics.isPaused()).toBe(false)
    await db.insert(mailJobs).values({ kind: 'flow_step', status: 'failed', attempts: 5, lastError: 'boom' })
    expect((await analytics.status()).totals.failed).toBe(1)
    expect(await analytics.retryFailed()).toBe(1)
    expect((await analytics.status()).totals).toMatchObject({ failed: 0, pending: 1 })
  })
})
