import { wordFact, wordStored } from '$lib/i18n/stored-fact'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { AppDatabase } from '$lib/server/db/context'
import { FakeInboundBucket, FakeSesReceiving } from '../../owlery/fake-receiving'
import { awsError, FakeSes, FakeSns } from '../../owlery/fake-ses'
import { ReceivingService } from '../../owlery/receiving'
import { OwleryService } from '../../owlery/service'
import { InMemoryOwleryStore, owlerySealKey } from '../../owlery/store'
import { EmailPlatform } from '../service'
import { EmailStore } from '../store'
import { emailBrandFromCssVars } from '../templates/brand'
import type { CampaignEventType } from './events'
import { CampaignService } from './service'

const hasDb = Boolean(process.env.DATABASE_URL)

const UNSUB_HTML = '<p>Hi {{ firstName | "there" }}</p><p><a href="{{ unsubscribe_url }}">Unsubscribe</a></p>'
const OWLERY_UNSUB_HTML = '<p>Hello</p><a href="{{owlery_unsubscribe_url}}">Unsubscribe</a>'
const ORIGIN = 'https://os.kindred.test'

/**
 * Campaigns end to end on the test database (Owlery's campaign-service tests, ported, plus what
 * eigenEnterprise adds): drafts, the unsubscribe-link rule, scheduling, pause/resume, the batched
 * send through the one send path with SES and SNS faked, double opt-in and unsubscribes honoured,
 * suppression, the reputation gate, restarts, SES-event stats and unsubscribe attribution.
 */
describe.skipIf(!hasDb)('CampaignService (test database)', () => {
  let db: AppDatabase
  let ses: FakeSes
  let store: EmailStore
  let platform: EmailPlatform
  let campaigns: CampaignService
  let events: { type: CampaignEventType; payload: Record<string, unknown> }[]
  let slept: number[]

  beforeAll(async () => {
    const { createScopedDrizzle, appSql } = await import('$lib/server/db')
    db = createScopedDrizzle(appSql)
  })

  async function wipe() {
    await db.execute('DELETE FROM mail_campaigns' as never)
    await db.execute('DELETE FROM mail_flow_log' as never)
    await db.execute('DELETE FROM mail_flow_enrollments' as never)
    await db.execute('DELETE FROM mail_flows' as never)
    await db.execute('DELETE FROM mail_contacts' as never)
    await db.execute('DELETE FROM mail_contact_lists' as never)
    await new EmailStore(db).clearAll()
  }

  beforeEach(async () => {
    await wipe()
    events = []
    slept = []
    ses = new FakeSes()
    ses.verify('hello@kindred.test')
    const sns = new FakeSns()
    store = new EmailStore(db)
    const settingsStore = new InMemoryOwleryStore()
    const owlery = new OwleryService({
      store: settingsStore,
      key: () => owlerySealKey('campaigns'),
      ses: ses.factory,
      sns: sns.factory,
      log: store,
      reputation: async () => platform.reputation,
      hostedMailDomain: async () => null,
    })
    await owlery.saveVerified({
      region: 'eu-central-1',
      accessKeyId: 'AKIA',
      secretAccessKey: 's',
      emailFrom: 'hello@kindred.test',
      testRecipient: 'owner@kindred.test',
      updatedBy: 'u1',
    })
    ses.sent.length = 0
    const emit = async (type: CampaignEventType, payload: Record<string, unknown>) => {
      events.push({ type, payload })
    }
    platform = new EmailPlatform({
      owlery,
      store,
      resolveMx: async () => [],
      receiving: new ReceivingService({
        store: settingsStore,
        credentials: () => owlery.settings(),
        ses: new FakeSesReceiving().factory,
        bucket: new FakeInboundBucket().factory,
        sns: sns.factory,
      }),
      receivingRecipients: async () => [],
      resolveTxt: async () => [],
      fetch: (async () => new Response('ok')) as unknown as typeof fetch,
      brand: async () => emailBrandFromCssVars(null, 'Kindred'),
      db,
      origin: () => ORIGIN,
      emit,
    })
    // The same service the platform holds, with the pause between mails recorded instead of slept.
    campaigns = new CampaignService({
      db,
      owlery,
      templates: platform.templates,
      audience: platform.audience,
      store,
      emit,
      origin: () => ORIGIN,
      sleep: async (ms) => {
        slept.push(ms)
      },
    })
  })

  afterAll(async () => {
    await wipe()
  })

  async function template(body = UNSUB_HTML, subject = 'Hi {{ firstName | "there" }}') {
    const t = await platform.templates.createTemplate({ name: 'News', layoutId: null }, 'u1')
    await platform.templates.updateTemplate(t.id, {
      name: 'News',
      subject,
      format: 'html',
      body,
      textBody: null,
      layoutId: null,
      sampleVariables: {},
    })
    return t.id
  }

  async function list(name = 'Newsletter', emails: string[] = ['sub@example.com'], doubleOptIn = false) {
    const l = await platform.audience.createList({ name, doubleOptIn }, 'u1')
    for (const email of emails) await platform.audience.addContact(l.id, { email, firstName: 'Ada' }, { confirmed: true })
    return l.id
  }

  const by = { principalId: 'u1' }
  const make = async (over: { body?: string; listIds?: string[]; subject?: string | null; preheader?: string | null } = {}) =>
    campaigns.create(
      {
        name: 'December',
        templateId: await template(over.body),
        listIds: over.listIds ?? [await list()],
        ...(over.subject !== undefined ? { subject: over.subject } : {}),
        ...(over.preheader !== undefined ? { preheader: over.preheader } : {}),
      },
      { principalId: 'u1', via: 'ui' },
    )

  describe('drafts (Owlery: createCampaign, getCampaign, listCampaigns, updateCampaign, deleteCampaign)', () => {
    it('creates a draft with its lists and the subscribed audience as its total', async () => {
      const c = await make()
      expect(c).toMatchObject({ status: 'draft', name: 'December', templateName: 'News', stats: { total: 1 } })
      expect(c.lists.map((l) => l.name)).toEqual(['Newsletter'])
      expect(events.map((e) => e.type)).toEqual(['email.campaign_created'])
    })

    it('refuses a sender that is not one of the company’s (Owlery: from domain not verified)', async () => {
      await expect(
        campaigns.create({ name: 'Bad', fromAddress: 'noreply@pending.example.com' }, { principalId: 'u1', via: 'ui' }),
      ).rejects.toThrow(/not one of your senders/)
    })

    it('reads, lists newest first, updates and deletes', async () => {
      const a = await make()
      const b = await campaigns.create({ name: 'Second' }, { principalId: 'u1', via: 'agent' })
      expect((await campaigns.list()).map((c) => c.id)).toEqual([b.id, a.id])
      const updated = await campaigns.update(a.id, { name: 'New', subject: 'New subject' }, by)
      expect(updated).toMatchObject({ name: 'New', subject: 'New subject' })
      await campaigns.delete(a.id, by)
      await expect(campaigns.get(a.id)).rejects.toThrow('That campaign does not exist (any more).')
    })
  })

  describe('scheduling (Owlery: scheduleCampaign, sendCampaign)', () => {
    it('DRAFT → scheduled when the email has an unsubscribe link', async () => {
      const c = await make()
      const s = await campaigns.schedule(c.id, null, by)
      expect(s.status).toBe('scheduled')
      expect(events.at(-1)).toMatchObject({ type: 'email.campaign_scheduled', payload: { audience: 1 } })
    })

    it('accepts Owlery’s {{owlery_unsubscribe_url}} placeholder too', async () => {
      const c = await make({ body: OWLERY_UNSUB_HTML })
      expect((await campaigns.schedule(c.id, null, by)).status).toBe('scheduled')
    })

    it('refuses an email without an unsubscribe link, lists without subscribers, a missing email', async () => {
      const noLink = await make({ body: '<p>No link</p>' })
      await expect(campaigns.schedule(noLink.id, null, by)).rejects.toThrow(/unsubscribe link/)
      const empty = await make({ listIds: [await list('Empty', [])] })
      await expect(campaigns.schedule(empty.id, null, by)).rejects.toThrow(/Nobody on these lists/)
      const bare = await campaigns.create({ name: 'Bare' }, { principalId: 'u1', via: 'ui' })
      await expect(campaigns.schedule(bare.id, null, by)).rejects.toThrow(/Choose the email/)
    })

    it('a future time waits; the tick starts only what is due', async () => {
      const c = await make()
      await campaigns.schedule(c.id, new Date(Date.now() + 86_400_000), by)
      expect(await campaigns.tick()).toEqual({ started: 0, sent: 0, finished: 0 })
      expect((await campaigns.get(c.id)).status).toBe('scheduled')
    })
  })

  describe('pause and resume (Owlery: pauseCampaign, resumeCampaign)', () => {
    it('pauses a scheduled campaign; resume before its time goes back to scheduled', async () => {
      const c = await make()
      await campaigns.schedule(c.id, new Date(Date.now() + 86_400_000), by)
      expect((await campaigns.pause(c.id, by)).status).toBe('paused')
      expect((await campaigns.resume(c.id, by)).status).toBe('scheduled')
    })

    it('a started send resumes running and carries on with whoever is left', async () => {
      const c = await make({ listIds: [await list('Big', ['a@x.co', 'b@x.co', 'c@x.co'])] })
      await campaigns.update(c.id, { batchSize: 1, batchWindowMinutes: 0 }, by)
      await campaigns.schedule(c.id, null, by)
      await campaigns.tick()
      expect(ses.sent).toHaveLength(1)
      await campaigns.pause(c.id, by)
      expect(await campaigns.tick()).toMatchObject({ sent: 0 })
      expect((await campaigns.resume(c.id, by)).status).toBe('running')
      await campaigns.tick()
      expect(ses.sent).toHaveLength(2)
    })
  })

  describe('the send (Owlery: processCampaignBatch, executeEmail)', () => {
    it('sends each subscriber one mail with its signed unsubscribe link, one-click headers and the campaign in the log', async () => {
      const c = await make()
      await campaigns.schedule(c.id, null, by)
      expect(await campaigns.tick()).toEqual({ started: 1, sent: 1, finished: 1 })
      const mail = ses.sent[0]!
      const [contact] = await platform.audience.contacts(c.lists[0]!.id)
      expect(mail).toMatchObject({ to: 'sub@example.com', subject: 'Hi Ada' })
      expect(mail.html).toContain(`${ORIGIN}/mail/unsubscribe/${contact!.token}?campaign=${c.id}`)
      expect(mail.html).not.toContain('{{')
      expect(mail.headers).toEqual([
        { name: 'List-Unsubscribe', value: `<${ORIGIN}/api/mail/unsubscribe/${contact!.token}?campaign=${c.id}>` },
        { name: 'List-Unsubscribe-Post', value: 'List-Unsubscribe=One-Click' },
      ])
      const [log] = await store.listMessages({ limit: 1 })
      expect(log).toMatchObject({ source: 'campaign', campaignId: c.id, status: 'sent' })
      const done = await campaigns.get(c.id)
      expect(done).toMatchObject({ status: 'sent', stats: { total: 1, sent: 1, pending: 0 } })
      expect(events.map((e) => e.type)).toEqual([
        'email.campaign_created',
        'email.campaign_scheduled',
        'email.campaign_started',
        'email.campaign_mail_sent',
        'email.campaign_sent',
      ])
    })

    it('applies the subject and preview-text overrides', async () => {
      const c = await make({ subject: 'Big news, {{ firstName }}', preheader: 'Only this week' })
      await campaigns.schedule(c.id, null, by)
      await campaigns.tick()
      expect(ses.sent[0]).toMatchObject({ subject: 'Big news, Ada' })
      expect(ses.sent[0]!.html).toContain('Only this week')
    })

    it('an address on two lists gets it once; pending double opt-in and unsubscribed people get nothing', async () => {
      const a = await list('A', ['both@x.co', 'only-a@x.co'])
      const b = await list('B', ['both@x.co'])
      const doi = await platform.audience.createList({ name: 'DOI', doubleOptIn: true }, 'u1')
      await platform.audience.addContact(doi.id, { email: 'pending@x.co' })
      ses.sent.length = 0
      const gone = (await platform.audience.addContact(a, { email: 'gone@x.co' }, { confirmed: true })).contact
      await platform.audience.unsubscribe(gone.token)
      const c = await make({ listIds: [a, b, doi.id] })
      await campaigns.schedule(c.id, null, by)
      await campaigns.tick()
      expect(ses.sent.map((m) => m.to).sort()).toEqual(['both@x.co', 'only-a@x.co'])
    })

    it('skips whoever unsubscribed after the send started', async () => {
      const l = await list('L', ['a@x.co', 'b@x.co'])
      const c = await make({ listIds: [l] })
      await campaigns.update(c.id, { batchSize: 1 }, by)
      await campaigns.schedule(c.id, null, by)
      await campaigns.tick()
      const b = (await platform.audience.contacts(l)).find((x) => x.email === 'b@x.co')!
      await platform.audience.unsubscribe(b.token)
      await campaigns.tick()
      expect(ses.sent.map((m) => m.to)).toEqual(['a@x.co'])
      const done = await campaigns.get(c.id)
      expect(done).toMatchObject({ status: 'sent', stats: { sent: 1, skipped: 1 } })
    })

    it('a suppressed address gets a suppressed delivery record, no mail', async () => {
      await store.addSuppression('sub@example.com', 'HARD_BOUNCE', 'test')
      const c = await make()
      await campaigns.schedule(c.id, null, by)
      await campaigns.tick()
      expect(ses.sent).toHaveLength(0)
      expect(await campaigns.get(c.id)).toMatchObject({ status: 'sent', stats: { suppressed: 1, sent: 0 } })
      expect(events.map((e) => e.type)).toContain('email.campaign_mail_suppressed')
    })

    it('keeps to the rate (mails per second) and the batch size; the batch window delays the next batch', async () => {
      const c = await make({ listIds: [await list('L', ['a@x.co', 'b@x.co', 'c@x.co'])] })
      await campaigns.update(c.id, { sendRate: 4, batchSize: 2, batchWindowMinutes: 5 }, by)
      await campaigns.schedule(c.id, null, by)
      expect(await campaigns.tick()).toMatchObject({ sent: 2 })
      expect(slept.filter((ms) => ms > 0).every((ms) => ms <= 250)).toBe(true)
      // The window: the next tick sends nothing yet.
      expect(await campaigns.tick()).toMatchObject({ sent: 0 })
      expect((await campaigns.getRow(c.id)).nextBatchAt!.getTime()).toBeGreaterThan(Date.now() + 4 * 60_000)
    })

    it('Amazon throttling puts the recipient back and backs off', async () => {
      const c = await make()
      await campaigns.schedule(c.id, null, by)
      ses.failSend = awsError('ThrottlingException', 'Maximum sending rate exceeded.')
      await campaigns.tick()
      const row = await campaigns.getRow(c.id)
      expect(row.status).toBe('running')
      expect(row.nextBatchAt!.getTime()).toBeGreaterThan(Date.now())
      const [r] = await campaigns.recipients(c.id)
      expect(r).toMatchObject({ status: 'pending', attempts: 1 })
    })

    it('a reputation hold pauses the campaign with the reason; the recipient waits', async () => {
      const c = await make()
      await campaigns.schedule(c.id, null, by)
      const gate = platform.reputation as unknown as { refusal: (s: unknown) => Promise<string | null> }
      const original = gate.refusal.bind(gate)
      gate.refusal = async () => 'Sending is on hold to protect your sender reputation.'
      try {
        await campaigns.tick()
      } finally {
        gate.refusal = original
      }
      const row = await campaigns.getRow(c.id)
      expect(row).toMatchObject({ status: 'paused', pausedReason: 'Sending is on hold to protect your sender reputation.' })
      expect((await campaigns.recipients(c.id))[0]).toMatchObject({ status: 'pending' })
      expect(events.at(-1)).toMatchObject({ type: 'email.campaign_paused', payload: { reason: row.pausedReason } })
    })

    it('repeated send failures pause it with a stored fact, worded in the reader language', async () => {
      const l = await list('Many', Array.from({ length: 12 }, (_, i) => `p${i}@x.co`))
      const c = await make({ listIds: [l] })
      await campaigns.schedule(c.id, null, by)
      ses.failSend = awsError('AccountSuspendedException', 'suspended')
      try {
        await campaigns.tick()
      } finally {
        ses.failSend = null
      }
      const row = await campaigns.getRow(c.id)
      expect(row.status).toBe('paused')
      expect(row.pausedReasonFact).toEqual({
        code: 'email_campaign_paused_send_failures',
        params: { count: 10, reason: { code: 'email_ses_err_suspended', params: {} } },
      })
      expect(row.pausedReason).toBe(wordFact(row.pausedReasonFact!, 'en'))
      expect(wordStored(row.pausedReasonFact, row.pausedReason, 'de')).toMatch(/^10 E-Mails hintereinander konnten nicht gesendet werden\. Der letzte Grund: Amazon hat den Versand/)
    })

    it('a sent campaign scheduled again reaches only the people who joined since (nobody twice)', async () => {
      const l = await list('L', ['a@x.co'])
      const c = await make({ listIds: [l] })
      await campaigns.schedule(c.id, null, by)
      await campaigns.tick()
      await platform.audience.addContact(l, { email: 'new@x.co' }, { confirmed: true })
      await campaigns.schedule(c.id, null, by)
      await campaigns.tick()
      expect(ses.sent.map((m) => m.to)).toEqual(['a@x.co', 'new@x.co'])
    })
  })

  describe('restarts', () => {
    it('settles a mail the dead server handed to Amazon as sent, and sends the one it never logged', async () => {
      const l = await list('L', ['a@x.co', 'b@x.co'])
      const c = await make({ listIds: [l] })
      await campaigns.schedule(c.id, null, by)
      await campaigns.start(c.id)
      // A server died mid-batch: a@ was claimed and sent (in the log), b@ claimed but never logged.
      await db.execute(`UPDATE mail_campaign_recipients SET status = 'sending', updated_at = now() - interval '1 minute' WHERE campaign_id = '${c.id}'` as never)
      const sent = await platform.owlery.send({ to: 'a@x.co', subject: 's', html: '<p>x</p>', text: 'x', source: 'campaign', campaignId: c.id })
      await db.execute(`UPDATE mail_campaigns SET lease_until = now() - interval '1 second' WHERE id = '${c.id}'` as never)
      ses.sent.length = 0
      await campaigns.tick()
      expect(ses.sent.map((m) => m.to)).toEqual(['b@x.co'])
      const rows = await campaigns.recipients(c.id)
      expect(rows.find((r) => r.email === 'a@x.co')).toMatchObject({ status: 'sent', messageId: sent.id })
      expect((await campaigns.get(c.id)).status).toBe('sent')
    })

    it('never sends again a mail that reached the log but not Amazon (no second copy)', async () => {
      const c = await make()
      await campaigns.schedule(c.id, null, by)
      await campaigns.start(c.id)
      await db.execute(`UPDATE mail_campaign_recipients SET status = 'sending', updated_at = now() - interval '1 minute' WHERE campaign_id = '${c.id}'` as never)
      await store.insertMessage({
        source: 'campaign',
        status: 'queued',
        fromAddress: 'hello@kindred.test',
        toAddress: 'sub@example.com',
        subject: 's',
        html: null,
        text: null,
        contentStored: false,
        campaignId: c.id,
      })
      await campaigns.tick()
      expect(ses.sent).toHaveLength(0)
      expect((await campaigns.recipients(c.id))[0]).toMatchObject({ status: 'failed' })
    })

    it('a live lease keeps a second server out', async () => {
      const c = await make()
      await campaigns.schedule(c.id, null, by)
      await campaigns.start(c.id)
      await db.execute(`UPDATE mail_campaigns SET lease_until = now() + interval '1 minute' WHERE id = '${c.id}'` as never)
      expect(await campaigns.runBatch(c.id, Date.now() + 10_000)).toEqual({ sent: 0, finished: false })
      expect(ses.sent).toHaveLength(0)
    })
  })

  describe('stats from SES events and unsubscribes (Owlery: updateCampaignAnalytics, unsubscribeContact)', () => {
    it('counts the first delivery, open and click of each mail, not the unsubscribe link, and bounces', async () => {
      const c = await make({ listIds: [await list('L', ['a@x.co', 'b@x.co'])] })
      await campaigns.schedule(c.id, null, by)
      await campaigns.tick()
      const logs = await store.listMessages({ limit: 10 })
      const of = (to: string) => logs.find((m) => m.toAddress === to)!
      const mail = (to: string) => ({ messageId: of(to).sesMessageId!, tags: { ee_message: [of(to).id] } })
      await platform.applySesEvent({ eventType: 'Delivery', mail: mail('a@x.co'), delivery: {} })
      await platform.applySesEvent({ eventType: 'Delivery', mail: mail('a@x.co'), delivery: {} })
      await platform.applySesEvent({ eventType: 'Open', mail: mail('a@x.co'), open: {} })
      await platform.applySesEvent({ eventType: 'Click', mail: mail('a@x.co'), click: { link: `${ORIGIN}/mail/unsubscribe/tok?campaign=${c.id}` } })
      await platform.applySesEvent({ eventType: 'Click', mail: mail('a@x.co'), click: { link: 'https://kindred.test/sale' } })
      await platform.applySesEvent({
        eventType: 'Bounce',
        mail: mail('b@x.co'),
        bounce: { bounceType: 'Permanent', bouncedRecipients: [{ emailAddress: 'b@x.co' }] },
      })
      expect((await campaigns.get(c.id)).stats).toMatchObject({ sent: 2, delivered: 1, opened: 1, clicked: 0, bounced: 1, hardBounced: 1 })
      // The first open/click per mail only reaches the listeners, so the real click after the unsubscribe click is not counted either.
      const types = events.map((e) => e.type)
      expect(types.filter((t) => t === 'email.campaign_mail_delivered')).toHaveLength(1)
      expect(types).toContain('email.campaign_mail_bounced')
    })

    it('an unsubscribe through the campaign’s link counts once for that campaign', async () => {
      const c = await make()
      await campaigns.schedule(c.id, null, by)
      await campaigns.tick()
      const [contact] = await platform.audience.contacts(c.lists[0]!.id)
      await platform.audience.unsubscribe(contact!.token)
      await campaigns.recordUnsubscribe(c.id, contact!.token)
      await campaigns.recordUnsubscribe(c.id, contact!.token)
      expect((await campaigns.get(c.id)).stats.unsubscribed).toBe(1)
      expect(events.filter((e) => e.type === 'email.campaign_mail_unsubscribed')).toHaveLength(1)
      // Contact-scoped links round-trip (Owlery: createContactUnsubUrl → unsubscribeContactFromLink).
      expect((await platform.audience.getContact(contact!.id))!).toMatchObject({ status: 'unsubscribed', unsubscribeReason: 'UNSUBSCRIBED' })
    })
  })
})
