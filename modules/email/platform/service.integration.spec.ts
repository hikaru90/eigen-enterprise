import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { AppDatabase } from '$lib/server/db/context'
import { dbInboxStore } from '../inbox/db-store'
import { receivingRecipients } from '../inbox/receiving-addresses'
import { INBOUND_RULE_SET } from '../inbox/receiving-contract'
import { FakeInboundBucket, FakeSesReceiving } from '../owlery/fake-receiving'
import { awsError, FakeSes, FakeSns } from '../owlery/fake-ses'
import { ReceivingService } from '../owlery/receiving'
import { OwleryService, ReputationHoldError } from '../owlery/service'
import { InMemoryOwleryStore, owlerySealKey } from '../owlery/store'
import { ReputationError } from './reputation-service'
import { EmailPlatform, EmailPlatformError } from './service'
import { EmailStore } from './store'
import { emailBrandFromCssVars } from './templates/brand'

const hasDb = Boolean(process.env.DATABASE_URL)

/**
 * The email platform end to end on the test database (domains → DNS → verify →
 * senders → the one send path → SES events → suppression → jobs), with SES and
 * SNS faked. Runs when DATABASE_URL is set.
 */
describe.skipIf(!hasDb)('EmailPlatform (test database)', () => {
  let db: AppDatabase
  let now = new Date('2026-11-04T12:00:00Z')
  const key = owlerySealKey('integration')
  let ses: FakeSes
  let platform: EmailPlatform
  let store: EmailStore
  let dmarc: string[][] = []
  let mx: Record<string, Array<{ exchange: string; priority: number }>> = {}
  let rules: FakeSesReceiving
  let fetched: string[] = []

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
    now = new Date('2026-11-04T12:00:00Z')
    ses = new FakeSes()
    ses.verify('hello@kindred.test')
    const sns = new FakeSns()
    store = new EmailStore(db)
    const owlerySettingsStore = new InMemoryOwleryStore()
    const owlery = new OwleryService({
      store: owlerySettingsStore,
      key: () => key,
      ses: ses.factory,
      sns: sns.factory,
      log: store,
      now: () => now.getTime(),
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
    dmarc = []
    mx = {}
    fetched = []
    rules = new FakeSesReceiving()
    platform = new EmailPlatform({
      owlery,
      store,
      resolveMx: async (name) => {
        const found = mx[name]
        if (!found) throw Object.assign(new Error('ENODATA'), { code: 'ENODATA' })
        return found
      },
      receiving: new ReceivingService({
        store: owlerySettingsStore,
        credentials: () => owlery.settings(),
        ses: rules.factory,
        bucket: new FakeInboundBucket().factory,
        sns: sns.factory,
      }),
      receivingRecipients: (domainIds) => receivingRecipients(dbInboxStore(db), domainIds),
      resolveTxt: async (name) => {
        if (name !== '_dmarc.kindred.com' || dmarc.length === 0) throw Object.assign(new Error('ENODATA'), { code: 'ENODATA' })
        return dmarc
      },
      fetch: (async (url: string) => {
        fetched.push(url)
        return new Response('ok')
      }) as unknown as typeof fetch,
      brand: async () => emailBrandFromCssVars(null, 'Kindred'),
      db,
      origin: () => 'https://os.kindred.test',
      emit: async () => {},
      now: () => now,
    })
  })

  afterAll(async () => {
    await wipe()
  })

  it('adds a domain with our DKIM key, shows its records and verifies it through the state machine', async () => {
    const d = await platform.addDomain('Kindred.com', 'u1')
    expect(d).toMatchObject({ name: 'kindred.com', status: 'PENDING', region: 'eu-central-1', sendable: false })
    expect(ses.domains.get('kindred.com')).toMatchObject({ dkimSelector: 'ee', mailFromDomain: 'mail.kindred.com' })
    expect(d.records.find((r) => r.purpose === 'dkim')!.value).toBe(`p=${d.publicKey}`)
    await expect(platform.addDomain('kindred.com', 'u1')).rejects.toThrow(/already added/)

    // Pending: the background check finds nothing yet.
    expect((await platform.refreshDomain(d.id)).status).toBe('PENDING')
    // DNS published + DMARC added.
    ses.verify('kindred.com')
    dmarc = [['v=DMARC1; p=none;']]
    const verified = await platform.refreshDomain(d.id)
    expect(verified).toMatchObject({ status: 'SUCCESS', isVerifying: false, dmarcAdded: true, sendable: true })
    expect(verified.records.every((r) => r.status === 'SUCCESS')).toBe(true)
  })

  it('adopts a domain already in the SES account: Amazon\'s DKIM and MAIL FROM, no new key, left at Amazon on removal', async () => {
    ses.existingDomain('kindred.com', { verified: true, dkimTokens: ['aaa', 'bbb', 'ccc'], mailFromDomain: null })
    const d = await platform.addDomain('kindred.com', 'u1')
    expect(ses.domains.has('kindred.com')).toBe(false)
    expect(d).toMatchObject({ name: 'kindred.com', adopted: true, publicKey: null, status: 'SUCCESS', sendable: true, isVerifying: false })
    const dkim = d.records.filter((r) => r.purpose === 'dkim')
    expect(dkim.map((r) => [r.type, r.name, r.value, r.status])).toEqual([
      ['CNAME', 'aaa._domainkey.kindred.com', 'aaa.dkim.amazonses.com', 'SUCCESS'],
      ['CNAME', 'bbb._domainkey.kindred.com', 'bbb.dkim.amazonses.com', 'SUCCESS'],
      ['CNAME', 'ccc._domainkey.kindred.com', 'ccc.dkim.amazonses.com', 'SUCCESS'],
    ])
    // Amazon's own MAIL FROM: no MAIL FROM records to publish.
    expect(d.records.some((r) => r.purpose === 'mail_from_mx' || r.purpose === 'spf')).toBe(false)

    await platform.deleteDomain(d.id)
    expect(ses.deleted).toEqual([])
    expect(await platform.getDomain(d.id)).toBeNull()
  })

  it('adopts a domain with a custom MAIL FROM and keeps that subdomain', async () => {
    ses.existingDomain('kindred.com', { verified: false, mailFromDomain: 'bounce.kindred.com' })
    const d = await platform.addDomain('kindred.com', 'u1')
    expect(d).toMatchObject({ adopted: true, mailFromDomain: 'bounce.kindred.com', status: 'PENDING', isVerifying: true })
    expect(d.records.find((r) => r.purpose === 'mail_from_mx')).toMatchObject({ name: 'bounce.kindred.com', host: 'bounce' })
  })

  it('receiving: warns with the current MX, provisions on the first domain, follows mailboxes, and switches off', async () => {
    const d = await platform.addDomain('kindred.com', 'u1')
    await expect(platform.setDomainReceiving(d.id, true, 'https://os.kindred.test')).rejects.toThrow(/not verified yet/)
    ses.verify('kindred.com')
    await platform.refreshDomain(d.id)

    mx['kindred.com'] = [
      { exchange: 'alt1.aspmx.l.google.com', priority: 5 },
      { exchange: 'aspmx.l.google.com', priority: 1 },
    ]
    expect((await platform.currentMx(d.id)).map((r) => r.exchange)).toEqual(['aspmx.l.google.com', 'alt1.aspmx.l.google.com'])
    expect((await platform.getDomain(d.id))!.records.some((r) => r.purpose === 'inbound_mx')).toBe(false)

    const inbox = dbInboxStore(db)
    const mailboxId = randomUUID()
    const at = new Date()
    await inbox.insertMailbox(
      { id: mailboxId, kind: 'shared', ownerUserId: null, groupId: 'g-1', displayName: null, disabledAt: null, createdBy: 'u1', createdAt: at, updatedAt: at },
      { address: 'info@kindred.com', mailboxId, domainId: d.id, primary: true, createdBy: 'u1', createdAt: at },
    )
    try {
      const on = await platform.setDomainReceiving(d.id, true, 'https://os.kindred.test')
      expect(on.receivingError).toBeNull()
      expect(on.domain.receiving).toBe(true)
      expect(on.domain.records.find((r) => r.purpose === 'inbound_mx')).toMatchObject({
        value: 'inbound-smtp.eu-central-1.amazonaws.com',
        status: 'PENDING',
      })
      expect(await platform.receivingState()).toMatchObject({ receivingStatus: 'waiting', receivingRuleSet: INBOUND_RULE_SET })
      expect(rules.ruleSets.get(INBOUND_RULE_SET)!.map((r) => r.recipients)).toEqual([['info@kindred.com']])

      // The owner switched MX: the record is seen.
      mx['kindred.com'] = [{ exchange: 'inbound-smtp.eu-central-1.amazonaws.com', priority: 10 }]
      expect((await platform.getDomain(d.id))!.records.find((r) => r.purpose === 'inbound_mx')!.status).toBe('SUCCESS')

      // A new alias joins the rules on the next sync.
      await inbox.insertAddress({ address: 'hello@kindred.com', mailboxId, domainId: d.id, primary: false, createdBy: 'u1', createdAt: at })
      expect(await platform.syncReceiving()).toBeNull()
      expect(rules.ruleSets.get(INBOUND_RULE_SET)!.map((r) => r.recipients)).toEqual([['hello@kindred.com', 'info@kindred.com']])

      // A domain with mailboxes cannot be removed (and Amazon is not touched).
      await expect(platform.deleteDomain(d.id)).rejects.toThrow('1 mailbox still uses kindred.com — remove or move it first')
      expect(ses.deleted).toEqual([])

      const off = await platform.setDomainReceiving(d.id, false, 'https://os.kindred.test')
      expect(off.receivingError).toBeNull()
      expect(off.domain.records.some((r) => r.purpose === 'inbound_mx')).toBe(false)
      expect(rules.ruleSets.get(INBOUND_RULE_SET)).toEqual([])
    } finally {
      await db.execute(`DELETE FROM mailboxes WHERE id = '${mailboxId}'` as never)
    }
  })

  it('receiving: a sync failure is returned in plain words and kept on the receiving state', async () => {
    const d = await platform.addDomain('kindred.com', 'u1')
    ses.verify('kindred.com')
    await platform.refreshDomain(d.id)
    rules.failures.set('activeRuleSet', awsError('AccessDenied'))
    const out = await platform.setDomainReceiving(d.id, true, 'https://os.kindred.test')
    expect(out.domain.receiving).toBe(true)
    expect(out.receivingError).toMatch(/receipt rules/)
    expect(await platform.receivingState()).toMatchObject({ receivingStatus: 'failed', receivingError: out.receivingError })
  })

  it('lists messages in, or outside, a set of statuses (the Mail view: pending apart from sent)', async () => {
    const base = { source: 'api' as const, fromAddress: 'hello@kindred.test', subject: 's', html: null, text: 'x', contentStored: true }
    for (const status of ['scheduled', 'queued', 'delivered', 'bounced'] as const) {
      await store.insertMessage({ ...base, status, toAddress: `${status}@x.co` })
    }
    const pending = await store.listMessages({ statuses: ['scheduled', 'queued'], limit: 10 })
    expect(pending.map((m) => m.status).sort()).toEqual(['queued', 'scheduled'])
    const sent = await store.listMessages({ excludeStatuses: ['scheduled', 'queued'], limit: 10 })
    expect(sent.map((m) => m.status).sort()).toEqual(['bounced', 'delivered'])
  })

  it('lists messages from, or not from, a set of sources (transactional apart from marketing mail)', async () => {
    const base = { status: 'delivered' as const, fromAddress: 'hello@kindred.test', subject: 's', html: null, text: 'x', contentStored: true }
    for (const source of ['system', 'api', 'flow', 'double_opt_in'] as const) {
      await store.insertMessage({ ...base, source, toAddress: `${source}@x.co` })
    }
    const marketing = await store.listMessages({ sources: ['flow'], limit: 10 })
    expect(marketing.map((m) => m.source)).toEqual(['flow'])
    const transactional = await store.listMessages({ excludeSources: ['flow'], limit: 10 })
    expect(transactional.map((m) => m.source).sort()).toEqual(['api', 'double_opt_in', 'system'])
  })

  it('the background pass re-checks only domains that are due', async () => {
    const d = await platform.addDomain('kindred.com', 'u1')
    expect(await platform.refreshDueDomains()).toBe(1)
    now = new Date(now.getTime() + 30_000)
    expect(await platform.refreshDueDomains()).toBe(0)
    now = new Date(now.getTime() + 60_000)
    ses.verify('kindred.com')
    expect(await platform.refreshDueDomains()).toBe(1)
    expect((await platform.getDomain(d.id))!.status).toBe('SUCCESS')
    expect(await platform.refreshDueDomains()).toBe(0)
  })

  it('a sender needs a verified domain; the default sender cannot be removed', async () => {
    const d = await platform.addDomain('kindred.com', 'u1')
    await expect(platform.addSender({ address: 'news@kindred.com', displayName: 'Kindred News' }, 'u1')).rejects.toThrow(/not verified yet/)
    await expect(platform.addSender({ address: 'x@elsewhere.test', displayName: null }, 'u1')).rejects.toThrow(/under Setup › Account/)
    ses.verify('kindred.com')
    await platform.refreshDomain(d.id)
    const sender = await platform.addSender({ address: 'News@Kindred.com', displayName: 'Kindred News' }, 'u1')
    expect(sender).toMatchObject({ address: 'news@kindred.com', domainId: d.id })

    const listed = await platform.listSenders()
    expect(listed.map((s) => [s.address, s.isDefault])).toEqual([
      ['hello@kindred.test', true],
      ['news@kindred.com', false],
    ])

    await platform.setDefaultSender(sender.id, 'u1')
    await expect(platform.deleteSender(sender.id)).rejects.toThrow(/default sender/)
    await expect(platform.deleteDomain(d.id)).rejects.toThrow(/default sender/)
  })

  it('sends through the one path, logs it, follows SES events and suppresses a hard bounce', async () => {
    const d = await platform.addDomain('kindred.com', 'u1')
    ses.verify('kindred.com')
    await platform.refreshDomain(d.id)
    await platform.addSender({ address: 'news@kindred.com', displayName: 'Kindred' }, 'u1')

    const sent = await platform.owlery.send({ to: 'Reader@x.co', subject: 'Hello', html: '<p>Hi</p>', text: 'Hi', from: 'news@kindred.com', source: 'api' })
    expect(sent.status).toBe('sent')
    expect(ses.sent[0]).toMatchObject({ from: '"Kindred" <news@kindred.com>', to: 'reader@x.co', tags: { ee_message: sent.id } })

    const mail = { messageId: sent.messageId!, tags: { ee_message: [sent.id] } }
    // Event times are Amazon's; the queued/sent rows carry the database clock.
    const later = (sec: number) => new Date(Date.now() + sec * 1000).toISOString()
    await platform.applySesEvent({ eventType: 'Delivery', mail, delivery: { timestamp: later(5) } })
    await platform.applySesEvent({ eventType: 'Open', mail, open: { timestamp: later(600) } })
    await platform.applySesEvent({ eventType: 'Open', mail, open: { timestamp: later(660) } })
    // A late Delivery never downgrades.
    await platform.applySesEvent({ eventType: 'Delivery', mail })
    let row = await store.getMessage(sent.id)
    expect(row!.status).toBe('opened')
    const timeline = (await store.events(sent.id)).map((e) => e.status)
    expect(timeline.filter((s) => s === 'opened')).toHaveLength(1)
    expect(timeline.slice(0, 3)).toEqual(['queued', 'sent', 'delivered'])

    await platform.applySesEvent({
      eventType: 'Bounce',
      mail,
      bounce: { bounceType: 'Permanent', bouncedRecipients: [{ emailAddress: 'reader@x.co' }] },
    })
    expect(await store.isSuppressed('READER@x.co')).toBe(true)
    const again = await platform.owlery.send({ to: 'reader@x.co', subject: 'Again', html: 'h', text: 't', source: 'api' })
    expect(again.status).toBe('suppressed')
    expect(ses.sent).toHaveLength(1)

    // Unknown messages (another install on the same topic) are ignored.
    expect(await platform.applySesEvent({ eventType: 'Delivery', mail: { messageId: 'other' } })).toEqual({ applied: false })
    row = await store.getMessage(again.id)
    expect(row!.status).toBe('suppressed')
  })

  it('webmail (S5): sends without a log row; its bounces and complaints still suppress, its other events change nothing', async () => {
    const d = await platform.addDomain('kindred.com', 'u1')
    ses.verify('kindred.com')
    await platform.refreshDomain(d.id)
    const raw = new TextEncoder().encode('From: ana@kindred.com\r\nSubject: Private\r\n\r\nBody\r\n')
    const { sesMessageId } = await platform.owlery.sendMailboxMail({
      fromAddress: 'ana@kindred.com',
      recipients: { to: ['friend@x.co'], cc: [], bcc: ['other@x.co'] },
      raw,
    })
    expect(ses.rawSent).toHaveLength(1)
    expect(await store.listMessages({ limit: 50 })).toHaveLength(0)

    const mail = { messageId: sesMessageId, tags: { ee_webmail: ['1'] } }
    expect(await platform.applySesEvent({ eventType: 'Delivery', mail })).toEqual({ applied: true })
    await platform.applySesEvent({ eventType: 'Bounce', mail, bounce: { bounceType: 'Permanent', bouncedRecipients: [{ emailAddress: 'friend@x.co' }] } })
    await platform.applySesEvent({ eventType: 'Complaint', mail, complaint: { complainedRecipients: [{ emailAddress: 'other@x.co' }] } })
    expect((await store.listSuppressions()).map((s) => [s.email, s.reason, s.source]).sort()).toEqual([
      ['friend@x.co', 'HARD_BOUNCE', 'webmail'],
      ['other@x.co', 'COMPLAINT', 'webmail'],
    ])
    expect(await store.listMessages({ limit: 50 })).toHaveLength(0)
    // The next webmail send to a suppressed address is refused whole.
    await expect(
      platform.owlery.sendMailboxMail({ fromAddress: 'ana@kindred.com', recipients: { to: ['friend@x.co'], cc: [], bcc: [] }, raw }),
    ).rejects.toThrow(/friend@x\.co is on the company’s suppression list/)
    expect(ses.rawSent).toHaveLength(1)
  })

  it('manual suppression: add and remove (also from Amazon’s list)', async () => {
    await platform.suppress(' Someone@X.co ', 'u1')
    expect((await store.listSuppressions()).map((s) => [s.email, s.reason, s.source])).toEqual([['someone@x.co', 'MANUAL', 'human:u1']])
    await platform.unsuppress('someone@x.co')
    expect(ses.unsuppressed).toEqual(['someone@x.co'])
    expect(await store.listSuppressions()).toEqual([])
    await expect(platform.suppress('nope', 'u1')).rejects.toBeInstanceOf(EmailPlatformError)
  })

  it('scheduled sends run from the job table once due, with retries', async () => {
    const at = new Date(now.getTime() + 3_600_000)
    const out = await platform.owlery.send({ to: 'later@x.co', subject: 'Later', html: 'h', text: 't', source: 'api', scheduledAt: at })
    expect(out.status).toBe('scheduled')
    expect(await platform.runJobs()).toEqual({ done: 0, failed: 0 })
    now = new Date(at.getTime() + 1000)
    ses.failSend = awsError('TooManyRequestsException')
    expect(await platform.runJobs()).toEqual({ done: 0, failed: 1 })
    ses.failSend = null
    now = new Date(now.getTime() + 61_000)
    expect(await platform.runJobs()).toEqual({ done: 1, failed: 0 })
    expect((await store.getMessage(out.id))!.status).toBe('sent')
  })

  it('SNS: only our topic; a confirmation is fetched from SNS and marks events ready', async () => {
    await platform.owlery.setupEvents('https://os.kindred.test')
    const topic = (await platform.owlery.settings())!.eventsTopicArn!
    const base = { MessageId: 'm', Message: 'x', Timestamp: 't', SignatureVersion: '2' as const, Signature: 's', SigningCertURL: 'u' }
    expect((await platform.handleSnsMessage({ ...base, Type: 'Notification', TopicArn: 'arn:other' })).status).toBe(403)
    const ok = await platform.handleSnsMessage({
      ...base,
      Type: 'SubscriptionConfirmation',
      TopicArn: topic,
      SubscribeURL: 'https://sns.eu-central-1.amazonaws.com/?Action=ConfirmSubscription',
      Token: 't',
    })
    expect(ok).toEqual({ status: 200, body: { ok: true, confirmed: true } })
    expect(fetched).toEqual(['https://sns.eu-central-1.amazonaws.com/?Action=ConfirmSubscription'])
    expect((await platform.owlery.settings())!.eventsStatus).toBe('ready')
    expect((await platform.handleSnsMessage({ ...base, Type: 'Notification', TopicArn: topic, Message: 'not json' })).status).toBe(400)
  })

  it('templates: layout + template render with the brand, send by id through the one path, strict variables', async () => {
    const t = platform.templates
    const layout = await t.createLayout('Brand', 'u1')
    expect(layout.body).toContain('{{ content }}')
    const tpl = await t.createTemplate({ name: 'Welcome', layoutId: layout.id }, 'u1')
    expect(await t.variablesOf(tpl)).toEqual([
      { name: 'firstName', required: false },
      { name: 'link', required: true },
    ])

    const sent = await t.send({ templateId: tpl.id, to: 'new@x.co', variables: { firstName: 'Ada', link: 'https://k.test' }, source: 'api' })
    expect(sent.status).toBe('sent')
    expect(ses.sent[0]).toMatchObject({ subject: 'Welcome, Ada!', to: 'new@x.co' })
    expect(ses.sent[0]!.html).toContain('Kindred')
    const row = await store.getMessage(sent.id)
    expect(row).toMatchObject({ templateId: tpl.id, source: 'api', contentStored: true })

    await expect(t.send({ templateId: tpl.id, to: 'new@x.co', variables: {} })).rejects.toMatchObject({ missing: ['link'] })
    expect(ses.sent).toHaveLength(1)

    // Edits are validated: a layout keeps its slot, a template its layout's format.
    await expect(t.updateLayout(layout.id, { name: 'Brand', format: 'mjml', body: '<mjml></mjml>' })).rejects.toThrow(/content/)
    await expect(
      t.updateTemplate(tpl.id, { name: 'W', subject: 's', format: 'html', body: '<p>x</p>', textBody: null, layoutId: layout.id, sampleVariables: {} }),
    ).rejects.toThrow(/MJML/)
    await expect(t.deleteLayout(layout.id)).rejects.toThrow(/Still used by Welcome/)

    const test = await t.sendTest(tpl.id, 'owner@kindred.test')
    expect(test.status).toBe('sent')
    expect((await store.getMessage(test.id))!.source).toBe('test')
  })

  it('contacts + flows: double opt-in, enrollment, send with one-click unsubscribe, wait, bounce unsubscribes', async () => {
    const a = platform.audience
    const t = platform.templates
    const tpl = await t.createTemplate({ name: 'Hello', layoutId: null }, 'u1')
    await t.updateTemplate(tpl.id, {
      name: 'Hello',
      subject: 'Hi {{ firstName | "there" }}',
      format: 'html',
      body: '<p>Hi {{ firstName | "there" }}</p><p><a href="{{ unsubscribe_url }}">Unsubscribe</a></p>',
      textBody: null,
      layoutId: null,
      sampleVariables: {},
    })
    const list = await a.createList({ name: 'Newsletter', doubleOptIn: true }, 'u1')
    const flow = await a.createFlow({ name: 'Welcome', triggerListId: list.id }, 'u1')
    await expect(a.setFlowStatus(flow.id, 'active')).rejects.toThrow(/at least one step/)
    await a.updateFlow(flow.id, {
      name: 'Welcome',
      triggerListId: list.id,
      steps: [
        { id: 's1', type: 'send', templateId: tpl.id },
        { id: 'w1', type: 'wait', amount: 1, unit: 'days' },
        { id: 's2', type: 'send', templateId: tpl.id },
      ],
    })
    await a.setFlowStatus(flow.id, 'active')

    // Double opt-in: pending + confirmation mail; no flow yet.
    const { contact } = await a.addContact(list.id, { email: 'Reader@X.co', firstName: 'Ada' })
    expect(contact).toMatchObject({ email: 'reader@x.co', status: 'pending' })
    expect(ses.sent.at(-1)!.text).toContain(`https://os.kindred.test/mail/confirm/${contact.token}`)
    expect(await a.enrollments(flow.id)).toEqual([])

    // Confirm → subscribed → enrolled; the job sends step 1 and starts the wait.
    expect((await a.confirm(contact.token))!.status).toBe('subscribed')
    expect(await platform.runJobs()).toEqual({ done: 1, failed: 0 })
    const welcome = ses.sent.at(-1)!
    expect(welcome).toMatchObject({ to: 'reader@x.co', subject: 'Hi Ada' })
    expect(welcome.html).toContain(`https://os.kindred.test/mail/unsubscribe/${contact.token}`)
    expect(welcome.headers).toEqual([
      { name: 'List-Unsubscribe', value: `<https://os.kindred.test/api/mail/unsubscribe/${contact.token}>` },
      { name: 'List-Unsubscribe-Post', value: 'List-Unsubscribe=One-Click' },
    ])
    let [e] = await a.enrollments(flow.id)
    expect(e).toMatchObject({ status: 'active', stepIndex: 1, currentNodeId: 'w1' })
    expect(e!.waitUntil).not.toBeNull()

    // A day later the wait is over: step 2 is sent and the run completes.
    now = new Date(now.getTime() + 86_400_000 + 1000)
    expect(await platform.runJobs()).toEqual({ done: 1, failed: 0 })
    ;[e] = await a.enrollments(flow.id)
    expect(e).toMatchObject({ status: 'completed', stepIndex: 3, currentNodeId: 'end' })
    expect((await a.flowLog(flow.id)).map((l) => l.event).reverse()).toEqual(['entered', 'email_sent', 'waiting', 'email_sent', 'completed'])

    // Re-adding the address neither duplicates nor re-enrolls.
    expect((await a.addContact(list.id, { email: 'reader@x.co' })).created).toBe(false)

    // A hard bounce unsubscribes the address everywhere; unsubscribe is idempotent.
    const other = await a.createList({ name: 'Customers', doubleOptIn: false }, 'u1')
    const { contact: c2 } = await a.addContact(other.id, { email: 'reader@x.co' })
    expect(c2.status).toBe('subscribed')
    await platform.applySesEvent({
      eventType: 'Bounce',
      mail: { messageId: 'ses-bounced', tags: { ee_message: [(await store.listMessages({ limit: 1 }))[0]!.id] } },
      bounce: { bounceType: 'Permanent', bouncedRecipients: [{ emailAddress: 'reader@x.co' }] },
    })
    expect((await a.getContact(c2.id))!).toMatchObject({ status: 'unsubscribed', unsubscribeReason: 'BOUNCED' })
    expect((await a.unsubscribe(contact.token))!.status).toBe('unsubscribed')
    expect(await a.unsubscribe('nope')).toBeNull()

    const imported = await a.importContacts(other.id, 'email,first\nnew@x.co,Grace\nbroken\n')
    expect(imported).toEqual({ added: 1, updated: 0, invalid: ['broken'] })
  })

  // ─── Owlery's flow canvas, contact books, contacts and double opt-in ──────

  async function helloTemplate(subject = 'Hi {{ firstName | "there" }}') {
    const t = platform.templates
    const tpl = await t.createTemplate({ name: 'Hello', layoutId: null }, 'u1')
    await t.updateTemplate(tpl.id, {
      name: 'Hello',
      subject,
      format: 'html',
      body: '<p>Hi {{ firstName | "there" }} from {{ company | "us" }}</p><p><a href="{{ unsubscribe_url }}">Unsubscribe</a></p>',
      textBody: null,
      layoutId: null,
      sampleVariables: {},
    })
    return tpl
  }

  it('flow graph (Owlery canvas): trigger → send (subject override) → wait → end; a removed node exits the person', async () => {
    const a = platform.audience
    const tpl = await helloTemplate()
    const list = await a.createList({ name: 'Customers', doubleOptIn: false, fields: ['company'] }, 'u1')
    const flow = await a.createFlow({ name: 'Canvas', triggerListId: list.id }, 'u1')
    expect((await a.getFlow(flow.id)).parsedGraph.nodes.map((n) => n.type)).toEqual(['trigger', 'end'])
    const graph = {
      nodes: [
        { id: 'trigger', type: 'trigger' as const, position: { x: 0, y: 0 }, data: {} },
        { id: 'send', type: 'sendEmail' as const, position: { x: 0, y: 140 }, data: { templateId: tpl.id, subject: 'Welcome to {{ company }}' } },
        { id: 'pause', type: 'wait' as const, position: { x: 0, y: 280 }, data: { amount: 2, unit: 'hours' as const } },
        { id: 'stop', type: 'end' as const, position: { x: 0, y: 420 }, data: {} },
      ],
      edges: [
        { id: 'e1', source: 'trigger', target: 'send' },
        { id: 'e2', source: 'send', target: 'pause' },
        { id: 'e3', source: 'pause', target: 'stop' },
      ],
    }
    // Two ways on from one step, or a loop, are refused on save.
    await expect(a.updateFlow(flow.id, { name: 'Canvas', triggerListId: list.id, graph: { ...graph, edges: [...graph.edges, { id: 'x', source: 'send', target: 'stop' }] } })).rejects.toThrow(
      /leads to 2 steps/,
    )
    const saved = await a.updateFlow(flow.id, { name: 'Canvas', triggerListId: list.id, graph })
    // A chain is also kept as steps for an older release.
    expect(saved.steps).toEqual([
      { id: 'send', type: 'send', templateId: tpl.id, subject: 'Welcome to {{ company }}' },
      { id: 'pause', type: 'wait', amount: 2, unit: 'hours' },
    ])
    await a.setFlowStatus(flow.id, 'active')

    const { contact } = await a.addContact(list.id, { email: 'ada@x.co', firstName: 'Ada', properties: { company: 'Acme' } })
    expect(await platform.runJobs()).toEqual({ done: 1, failed: 0 })
    expect(ses.sent.at(-1)).toMatchObject({ to: 'ada@x.co', subject: 'Welcome to Acme' })
    expect(ses.sent.at(-1)!.html).toContain('from Acme')
    let [e] = await a.enrollments(flow.id)
    expect(e).toMatchObject({ status: 'active', currentNodeId: 'pause' })

    // The wait node is deleted while the person waits: they leave with the reason.
    await a.updateFlow(flow.id, {
      name: 'Canvas',
      triggerListId: list.id,
      graph: { nodes: graph.nodes.filter((n) => n.id !== 'pause'), edges: [graph.edges[0]!, { id: 'e4', source: 'send', target: 'stop' }] },
    })
    now = new Date(now.getTime() + 3 * 3_600_000)
    expect(await platform.runJobs()).toEqual({ done: 1, failed: 0 })
    ;[e] = await a.enrollments(flow.id)
    expect(e).toMatchObject({ status: 'exited' })
    expect((await a.flowLog(flow.id))[0]).toMatchObject({ event: 'exited', stepId: 'pause' })
    expect(contact.status).toBe('subscribed')
  })

  it('contacts (Owlery contact-service): upsert, emailConfirmed skips the confirmation mail, never re-subscribes, explicit unsubscribe', async () => {
    const a = platform.audience
    const list = await a.createList({ name: 'Newsletter', doubleOptIn: true }, 'u1')
    const before = ses.sent.length

    // Upsert: the second add updates names and merges properties.
    const first = await a.addContact(list.id, { email: 'Ada@X.co', firstName: 'Ada', properties: { plan: 'free' } })
    expect(first).toMatchObject({ created: true, doiSent: true, doiError: null, contact: { email: 'ada@x.co', status: 'pending' } })
    expect(first.contact.confirmationSentAt).not.toBeNull()
    expect(ses.sent).toHaveLength(before + 1)
    // Re-adding a still-pending address sends the confirmation again (Owlery).
    const again = await a.addContact(list.id, { email: 'ada@x.co', lastName: 'Lovelace', properties: { company: 'Analytical' } })
    expect(again).toMatchObject({ created: false, doiSent: true, contact: { firstName: 'Ada', lastName: 'Lovelace', properties: { plan: 'free', company: 'Analytical' } } })
    expect(ses.sent).toHaveLength(before + 2)

    // emailConfirmed: a new contact is stored subscribed, no mail (Owlery 4192fe1).
    const pre = await a.addContact(list.id, { email: 'pre@x.co', emailConfirmed: true })
    expect(pre).toMatchObject({ created: true, doiSent: false, contact: { status: 'subscribed' } })
    expect(ses.sent).toHaveLength(before + 2)
    // … and confirms a pending one.
    expect((await a.addContact(list.id, { email: 'ada@x.co', emailConfirmed: true })).contact.status).toBe('subscribed')

    // An unsubscribed contact is never re-subscribed by an add, emailConfirmed or not.
    const gone = await a.addContact(list.id, { email: 'gone@x.co', subscribed: false })
    expect(gone.contact).toMatchObject({ status: 'unsubscribed', unsubscribeReason: 'UNSUBSCRIBED' })
    expect((await a.addContact(list.id, { email: 'gone@x.co', emailConfirmed: true })).contact.status).toBe('unsubscribed')
    expect((await a.addContact(list.id, { email: 'gone@x.co' })).contact.status).toBe('unsubscribed')
    expect(ses.sent).toHaveLength(before + 2)

    // A property must be text-like and named like a variable.
    await expect(a.addContact(list.id, { email: 'p@x.co', properties: { 'bad name': 'x' } })).rejects.toThrow(/property name/)
  })

  it('contacts: search and pages, edit, re-subscribe enrolls, bulk add (background job) and bulk remove', async () => {
    const a = platform.audience
    const list = await a.createList({ name: 'Customers', doubleOptIn: false }, 'u1')
    for (const n of [1, 2, 3, 4, 5]) {
      await a.addContact(list.id, { email: `user${n}@x.co` })
      now = new Date(now.getTime() + 1000)
    }
    await a.addContact(list.id, { email: 'other@y.co' })

    const page1 = await a.searchContacts({ listId: list.id, search: 'user', limit: 2 })
    expect(page1.items.map((c) => c.email)).toEqual(['user5@x.co', 'user4@x.co'])
    const page2 = await a.searchContacts({ listId: list.id, search: 'user', limit: 2, cursor: page1.nextCursor! })
    expect(page2.items.map((c) => c.email)).toEqual(['user3@x.co', 'user2@x.co'])
    const page3 = await a.searchContacts({ listId: list.id, search: 'user', limit: 2, cursor: page2.nextCursor! })
    expect(page3).toMatchObject({ items: [{ email: 'user1@x.co' }], nextCursor: null })
    await expect(a.searchContacts({ listId: list.id, cursor: 'garbage' })).rejects.toThrow(/cursor/)

    // Edit: address, properties ("" removes), and the subscription.
    const [c] = (await a.searchContacts({ listId: list.id, search: 'user1' })).items
    await expect(a.updateContact(c!.id, { email: 'user2@x.co' })).rejects.toThrow(/already/)
    const edited = await a.updateContact(c!.id, { email: 'first@x.co', properties: { plan: 'pro', tmp: 'x' } })
    expect((await a.updateContact(edited.id, { properties: { tmp: '' } })).properties).toEqual({ plan: 'pro' })
    expect((await a.updateContact(edited.id, { subscribed: false })).status).toBe('unsubscribed')
    const tpl = await helloTemplate()
    const flow = await a.createFlow({ name: 'Back', triggerListId: list.id }, 'u1')
    await a.updateFlow(flow.id, { name: 'Back', triggerListId: list.id, steps: [{ id: 's', type: 'send', templateId: tpl.id }] })
    await a.setFlowStatus(flow.id, 'active')
    expect((await a.updateContact(edited.id, { subscribed: true })).status).toBe('subscribed')
    expect((await a.enrollments(flow.id)).map((e) => e.email)).toEqual(['first@x.co'])

    // Bulk add runs as a background job, each contact like addContact; a bad one is skipped.
    await expect(a.bulkAddContacts(list.id, [{ email: 'b1@x.co', properties: { plan: 'a' } }, { email: 'not-an-address' }, { email: 'b2@x.co', subscribed: false }])).resolves.toEqual({ queued: 3 })
    await platform.runJobs()
    expect((await a.searchContacts({ listId: list.id, search: 'b1@' })).items[0]).toMatchObject({ status: 'subscribed', properties: { plan: 'a' } })
    expect((await a.searchContacts({ listId: list.id, search: 'b2@' })).items[0]).toMatchObject({ status: 'unsubscribed' })

    // Bulk remove by id and by address, only on this list.
    const other = await a.createList({ name: 'Other', doubleOptIn: false }, 'u1')
    await a.addContact(other.id, { email: 'user3@x.co' })
    expect(await a.bulkRemoveContacts(list.id, { emails: ['USER3@x.co', 'user4@x.co', 'nobody@x.co'] })).toBe(2)
    expect(await a.bulkRemoveContacts(list.id, { ids: [edited.id] })).toBe(1)
    expect((await a.contacts(other.id)).map((x) => x.email)).toEqual(['user3@x.co'])
  })

  it('double opt-in (Owlery double-opt-in-service): the link works 7 days, a resend renews it; already-subscribed stays', async () => {
    const a = platform.audience
    const list = await a.createList({ name: 'Newsletter', doubleOptIn: true }, 'u1')
    const { contact } = await a.addContact(list.id, { email: 'late@x.co' })
    now = new Date(now.getTime() + 8 * 24 * 3_600_000)
    expect(a.confirmationExpired((await a.getContact(contact.id))!)).toBe(true)
    expect(await a.confirm(contact.token)).toMatchObject({ status: 'pending', expired: true })
    await a.resendConfirmation(contact.id)
    expect(await a.confirm(contact.token)).toMatchObject({ status: 'subscribed', expired: false })
    expect(await a.confirm(contact.token)).toMatchObject({ status: 'subscribed', expired: false })
    await expect(a.resendConfirmation(contact.id)).rejects.toThrow(/not waiting/)
    expect(await a.confirm('no-such-token')).toBeNull()
  })

  it('contact books (Owlery contact-book-service): custom fields, duplicate, the confirmation mail as a builder template', async () => {
    const a = platform.audience
    await expect(a.createList({ name: 'X', doubleOptIn: true, fields: ['plan name'] }, 'u1')).rejects.toThrow(/field name/)
    await expect(a.createList({ name: 'X', doubleOptIn: true, fields: ['email'] }, 'u1')).rejects.toThrow(/built in/)
    const list = await a.createList({ name: 'Members', doubleOptIn: true, emoji: '🦉', fields: [' plan ', 'company', 'plan'] }, 'u1')
    expect(list.fields).toEqual(['plan', 'company'])
    expect((await a.updateList(list.id, { fields: ['tier'] })).fields).toEqual(['tier'])
    expect((await a.updateList(list.id, { description: 'People' })).name).toBe('Members')

    // The confirmation mail must carry the link; the sender must be one of the senders.
    const plain = await helloTemplate()
    await expect(a.setDoubleOptInMail(list.id, { from: null, subject: null, templateId: plain.id })).rejects.toThrow(/confirm_url/)
    await expect(a.setDoubleOptInMail(list.id, { from: 'nobody@elsewhere.test', subject: null, templateId: null })).rejects.toThrow(/not one of the senders/)

    // A builder (owl) confirmation mail with the Confirm button, then a subject of our own.
    const { templateId } = await a.createDoubleOptInTemplate(list.id, 'u1')
    const tpl = await platform.templates.getTemplate(templateId)
    expect(tpl.format).toBe('owl')
    expect((await platform.templates.variablesOf(tpl)).map((v) => v.name)).toContain('confirm_url')
    await a.setDoubleOptInMail(list.id, { from: null, subject: 'Confirm {{ list_name }}, {{ firstName | "friend" }}', templateId })
    const { contact } = await a.addContact(list.id, { email: 'owl@x.co', firstName: 'Hedwig' })
    const mail = ses.sent.at(-1)!
    expect(mail).toMatchObject({ to: 'owl@x.co', subject: 'Confirm Members, Hedwig' })
    expect(mail.html).toContain(`https://os.kindred.test/mail/confirm/${contact.token}`)
    expect((await store.getMessage((await store.listMessages({ limit: 1 }))[0]!.id))!.source).toBe('double_opt_in')

    // The HTML form (API doubleOptInContent) becomes the list's own HTML template.
    await expect(a.setDoubleOptInHtml(list.id, '<p>No link here</p>', 'u1')).rejects.toThrow(/confirm_url/)
    const html = await a.setDoubleOptInHtml(list.id, '<p><a href="{{doubleOptInUrl}}">Yes</a></p>', 'u1')
    expect((await platform.templates.getTemplate(html.doiTemplateId!)).format).toBe('html')

    // A template that is a list's confirmation mail cannot be deleted.
    await expect(platform.templates.deleteTemplate(html.doiTemplateId!)).rejects.toThrow(/confirmation mail of “Members”/)

    // Duplicate: the settings, not the people.
    const copy = await a.duplicateList(list.id, 'u1')
    expect(copy).toMatchObject({ name: 'Members (copy)', emoji: '🦉', fields: ['tier'], doubleOptIn: true, doiTemplateId: html.doiTemplateId, publicSignup: false })
    expect(await a.contacts(copy.id)).toEqual([])
  })

  it('API v1 sends: several To, Cc, Bcc and attachments go out as one raw mail; suppressed addresses are left out', async () => {
    await store.addSuppression('bounced@x.co', 'HARD_BOUNCE', 'test')
    const out = await platform.owlery.send({
      to: 'a@x.co',
      moreTo: ['bounced@x.co', 'b@x.co'],
      cc: ['c@x.co'],
      bcc: ['d@x.co'],
      subject: 'Report',
      text: 'Hi',
      html: '<p>Hi</p>',
      source: 'api',
      attachments: [{ filename: 'r.txt', content: Buffer.from('hello').toString('base64') }],
    })
    expect(out.status).toBe('sent')
    const raw = ses.rawSent.at(-1)!
    expect(raw.recipients).toEqual({ to: ['a@x.co', 'b@x.co'], cc: ['c@x.co'], bcc: ['d@x.co'] })
    const mime = Buffer.from(raw.raw).toString('utf8')
    expect(mime).toContain('filename=r.txt')
    expect(mime).not.toMatch(/^Bcc:/m)
    const row = (await store.getMessage(out.id))!
    expect(row).toMatchObject({ toAddress: 'a@x.co', recipients: { to: ['a@x.co', 'b@x.co'], cc: ['c@x.co'], bcc: ['d@x.co'] }, attachments: [{ filename: 'r.txt', content: '' }] })
    expect((await store.events(out.id)).map((e) => e.status)).toContain('suppressed')

    // An answer threads under the first mail; a scheduled one can be moved.
    const reply = await platform.owlery.send({ to: 'a@x.co', subject: 'Re: Report', text: 'More', html: '<p>More</p>', source: 'api', inReplyTo: out.id })
    expect(Buffer.from(ses.rawSent.at(-1)!.raw).toString('utf8')).toMatch(/In-Reply-To: <raw-1@eu-central-1\.amazonses\.com>/)
    expect(reply.status).toBe('sent')
    const later = await platform.owlery.send({ to: 'a@x.co', subject: 'Later', text: 't', html: '<p>t</p>', source: 'api', scheduledAt: new Date(now.getTime() + 3_600_000) })
    await platform.rescheduleScheduled(later.id, new Date(now.getTime() + 7_200_000))
    expect((await store.getMessage(later.id))!.scheduledAt).toEqual(new Date(now.getTime() + 7_200_000))
    await platform.cancelScheduled(later.id)
    expect((await store.getMessage(later.id))!.status).toBe('cancelled')

    // Every To suppressed: logged, not sent.
    const none = await platform.owlery.send({ to: 'bounced@x.co', cc: ['c@x.co'], subject: 's', text: 't', html: '<p>t</p>', source: 'api' })
    expect(none.status).toBe('suppressed')
  })
})

/**
 * Sender reputation end to end on the test database (plan/mail-reputation.md):
 * SES events → the ledger → the send gate → the hourly check → an admin's resume.
 */
describe.skipIf(!hasDb)('sender reputation (test database, plan/mail-reputation.md)', () => {
  let db: AppDatabase
  let now = new Date('2026-11-27T12:00:00Z')
  let ses: FakeSes
  let owlery: OwleryService
  let platform: EmailPlatform
  let store: EmailStore

  beforeAll(async () => {
    const { createScopedDrizzle, appSql } = await import('$lib/server/db')
    db = createScopedDrizzle(appSql)
  })

  beforeEach(async () => {
    store = new EmailStore(db)
    await store.clearAll()
    now = new Date('2026-11-27T12:00:00Z')
    ses = new FakeSes()
    ses.verify('hello@kindred.test')
    const sns = new FakeSns()
    const settingsStore = new InMemoryOwleryStore()
    owlery = new OwleryService({
      store: settingsStore,
      key: () => owlerySealKey('reputation'),
      ses: ses.factory,
      sns: sns.factory,
      log: store,
      reputation: async () => platform.reputation,
      now: () => now.getTime(),
    })
    await owlery.saveVerified({
      region: 'eu-central-1',
      accessKeyId: 'AKIA',
      secretAccessKey: 's',
      emailFrom: 'hello@kindred.test',
      testRecipient: 'owner@kindred.test',
      updatedBy: 'u1',
    })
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
      origin: () => 'https://os.kindred.test',
      emit: async () => {},
      now: () => now,
    })
  })

  afterAll(async () => {
    await new EmailStore(db).clearAll()
  })

  /** n API mails through the one send path, each with its SES Send event; the first `bounces` bounce permanently. */
  async function sendApiMail(n: number, bounces: number) {
    for (let i = 0; i < n; i++) {
      const out = await owlery.send({
        to: `p${i}@example.com`,
        subject: 'Hi',
        text: 't',
        html: '<p>t</p>',
        source: 'api',
      })
      const mail = {
        messageId: out.messageId!,
        timestamp: now.toISOString(),
        tags: { ee_message: [out.id] },
        destination: [`p${i}@example.com`],
      }
      await platform.applySesEvent({ eventType: 'Send', mail })
      if (i < bounces) {
        const bounce = {
          eventType: 'Bounce',
          mail,
          bounce: {
            bounceType: 'Permanent',
            bounceSubType: 'General',
            feedbackId: `fb-${i}`,
            bouncedRecipients: [{ emailAddress: `p${i}@example.com` }],
          },
        }
        await platform.applySesEvent(bounce)
        // SNS delivers at least once: the redelivery counts once.
        await platform.applySesEvent(bounce)
      }
    }
  }

  it('holds every mail but system mail once 5% bounced, and records the check', async () => {
    await sendApiMail(100, 5)
    const view = await platform.reputation.check()
    expect(view).toMatchObject({
      band: 'held',
      sendingHeld: true,
      rates: { recipients: 100, bounces: 5 },
    })

    await expect(
      owlery.send({ to: 'new@example.com', subject: 'x', text: 't', html: 'h', source: 'agent' }),
    ).rejects.toBeInstanceOf(ReputationHoldError)
    await expect(
      owlery.send({ to: 'new@example.com', subject: 'x', text: 't', html: 'h', source: 'agent' }),
    ).rejects.toThrow(/on hold/)
    // Sign-in codes still go out.
    await expect(
      owlery.send({
        to: 'owner@kindred.test',
        subject: 'Your code',
        text: '123',
        html: '123',
        source: 'system',
      }),
    ).resolves.toMatchObject({ status: 'sent' })

    const { checks } = await platform.reputation.history()
    expect(checks[0]).toMatchObject({
      band: 'held',
      recipients: 100,
      bounces: 5,
      awsStatus: 'HEALTHY',
      mode: 'own',
      awsError: null,
    })
  })

  it('counts personal mail as one slice with no sender, and keeps no address in the ledger', async () => {
    const mail = {
      messageId: 'raw-1',
      timestamp: now.toISOString(),
      tags: { ee_webmail: ['1'] },
      destination: ['a@x.co', 'b@x.co'],
    }
    await platform.applySesEvent({ eventType: 'Send', mail })
    await platform.applySesEvent({
      eventType: 'Bounce',
      mail,
      bounce: {
        bounceType: 'Permanent',
        feedbackId: 'w1',
        bouncedRecipients: [{ emailAddress: 'a@x.co' }],
      },
    })
    const rows = await store.reputationWindow(new Date(now.getTime() - 1000), 10)
    expect(rows).toEqual(
      expect.arrayContaining([
        {
          sesMessageId: 'raw-1',
          kind: 'send',
          recipients: 2,
          origin: 'webmail',
          sender: null,
          ref: null,
        },
        {
          sesMessageId: 'raw-1',
          kind: 'hard_bounce',
          recipients: 1,
          origin: 'webmail',
          sender: null,
          ref: null,
        },
      ]),
    )
    expect(JSON.stringify(rows)).not.toContain('@x.co')
  })

  it("Amazon's review holds sending and cannot be resumed here; once lifted, an admin resumes and the window restarts", async () => {
    await sendApiMail(100, 6)
    ses.enforcement = 'PROBATION'
    expect((await platform.reputation.check()).band).toBe('held')
    await expect(platform.reputation.resume('u1', 'cleaned the list')).rejects.toThrow(
      /Amazon itself holds this account \(PROBATION\)/,
    )

    ses.enforcement = 'HEALTHY'
    now = new Date(now.getTime() + 1000)
    await expect(platform.reputation.resume('u1', '  ')).rejects.toBeInstanceOf(ReputationError)
    const { view, reset } = await platform.reputation.resume('u1', 'removed the bought list')
    expect(reset).toMatchObject({
      resetBy: 'u1',
      reason: 'removed the bought list',
      band: 'held',
      recipients: 100,
    })
    expect(view).toMatchObject({ band: 'unjudged', sendingHeld: false, rates: { recipients: 0 } })
    await expect(
      owlery.send({ to: 'new@example.com', subject: 'x', text: 't', html: 'h', source: 'agent' }),
    ).resolves.toMatchObject({ status: 'sent' })
    await expect(platform.reputation.resume('u1', 'again')).rejects.toThrow(/Nothing is on hold/)
  })

  it('a failed read of Amazon is recorded and never lifts the hold Amazon gave', async () => {
    ses.enforcement = 'SHUTDOWN'
    expect((await platform.reputation.check()).band).toBe('paused')
    ses.failAccount = Object.assign(new Error('throttled'), {
      name: 'TooManyRequestsException',
      $metadata: {},
    })
    const view = await platform.reputation.check()
    expect(view.band).toBe('paused')
    expect(view.lastCheck?.awsError).toMatch(/limiting/)
  })

  it('a scheduled mail due while held fails with the reason instead of going out', async () => {
    const at = new Date(now.getTime() + 60_000)
    const scheduled = await owlery.send({
      to: 'later@example.com',
      subject: 'x',
      text: 't',
      html: 'h',
      source: 'api',
      scheduledAt: at,
    })
    await sendApiMail(100, 10)
    await platform.reputation.check()
    now = new Date(at.getTime() + 1000)
    await owlery.sendScheduled(scheduled.id)
    const row = await store.getMessage(scheduled.id)
    expect(row).toMatchObject({ status: 'failed' })
    expect(row!.error).toMatch(/on hold/)
  })

  it('the tick checks once an hour', async () => {
    expect((await platform.tick()).reputationChecked).toBe(true)
    expect((await platform.tick()).reputationChecked).toBe(false)
    now = new Date(now.getTime() + 61 * 60 * 1000)
    expect((await platform.tick()).reputationChecked).toBe(true)
  })
})
