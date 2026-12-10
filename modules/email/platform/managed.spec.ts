import { describe, expect, it } from 'vitest'
import { InMemoryMailLog } from './memory-log'
import { FakeSes, FakeSns } from '../owlery/fake-ses'
import { MANAGED } from '../owlery/managed-fixtures'
import { OwleryService } from '../owlery/service'
import { InMemoryOwleryStore, owlerySealKey } from '../owlery/store'
import { EmailPlatform, EmailPlatformError, HOSTED_DOMAIN_CREATOR, MANAGED_DOMAIN_PENDING_MESSAGE } from './service'
import type { DomainRow, EmailStore } from './store'

/** Just the domain/sender/suppression slice of EmailStore the managed paths touch. */
function memoryStore() {
  const domains = new Map<string, DomainRow>()
  const senders: { address: string; domainId: string | null }[] = []
  const removed: string[] = []
  let seq = 0
  const store = {
    listDomains: async () => [...domains.values()],
    getDomain: async (id: string) => domains.get(id) ?? null,
    getDomainByName: async (name: string) => [...domains.values()].find((d) => d.name === name) ?? null,
    insertDomain: async (v: Partial<DomainRow>) => {
      const row = {
        id: `d-${++seq}`, status: 'NOT_STARTED', publicKey: null, dkimTokens: null, mailFromDomain: null, adopted: false,
        dkimStatus: 'NOT_STARTED', mailFromStatus: 'NOT_STARTED', dmarcAdded: false, tracking: false, receiving: false,
        errorMessage: null, isVerifying: true, lastCheckedAt: null, createdAt: new Date(), updatedAt: new Date(), ...v,
      } as DomainRow
      domains.set(row.id, row)
      return row
    },
    updateDomain: async (id: string, patch: Partial<DomainRow>) => {
      const row = { ...domains.get(id)!, ...patch }
      domains.set(id, row)
      return row
    },
    deleteDomain: async (id: string) => void domains.delete(id),
    mailboxesOnDomain: async () => 0,
    upsertSender: async (v: { address: string; domainId: string | null }) => {
      const at = senders.findIndex((x) => x.address === v.address)
      if (at >= 0) senders[at] = v
      else senders.push(v)
      return v
    },
    removeSuppression: async (e: string) => (removed.push(e), true),
  }
  return { store: store as unknown as EmailStore, domains, senders, removed }
}

function setup() {
  const ses = new FakeSes()
  const owlery = new OwleryService({
    store: new InMemoryOwleryStore(),
    key: () => owlerySealKey('k'),
    ses: ses.factory,
    sns: new FakeSns().factory,
    log: new InMemoryMailLog(),
    managed: () => MANAGED,
  })
  const m = memoryStore()
  const fetched: string[] = []
  const platform = new EmailPlatform({
    owlery,
    store: m.store,
    resolveTxt: async () => [],
    resolveMx: async () => [],
    receiving: { state: async () => { throw new Error('managed mode never reads receiving state') } } as never,
    receivingRecipients: async () => [],
    fetch: (async (url: string) => (fetched.push(url), new Response('ok'))) as never,
    brand: async () => ({}) as never,
    db: async () => ({}) as never,
    origin: () => 'https://os.example',
    emit: async () => {},
  })
  // Like the real box key: reads are scoped by the ee-box tag (plan/managed-mail.md, T0).
  ses.tagScopedReads = true
  return { ses, owlery, platform, fetched, ...m }
}

const PROVISIONING = ['createIdentity', 'createDomainIdentity', 'deleteIdentity', 'ensureEventDestination', 'isSandbox']

describe('EmailPlatform domains in managed mode', () => {
  it('adds the row without key or SES call; pending until SES knows it; then Easy DKIM CNAMEs', async () => {
    const { platform, ses } = setup()
    const d = await platform.addDomain('kindred.test', 'u1')
    expect(d).toMatchObject({ publicKey: null, errorMessage: MANAGED_DOMAIN_PENDING_MESSAGE, sendable: false })
    expect(ses.calls).toEqual([])
    expect((await platform.refreshDomain(d.id)).errorMessage).toBe(MANAGED_DOMAIN_PENDING_MESSAGE)
    ses.existingDomain('kindred.test', { dkimTokens: ['a1', 'b2', 'c3'] })
    const ready = await platform.refreshDomain(d.id)
    expect(ready.status).toBe('SUCCESS')
    expect(ready.records.filter((r) => r.purpose === 'dkim').map((r) => r.value)).toEqual([
      'a1.dkim.amazonses.com', 'b2.dkim.amazonses.com', 'c3.dkim.amazonses.com',
    ])
    expect(ses.calls.filter((c) => PROVISIONING.includes(c))).toEqual([])
  })

  it('before the control plane creates the identity, Amazon says AccessDenied: still pending, never the own-SES IAM advice', async () => {
    const { platform } = setup()
    const d = await platform.addDomain('kindred.test', 'u1')
    const checked = await platform.refreshDomain(d.id)
    expect(checked).toMatchObject({ status: 'NOT_STARTED', errorMessage: MANAGED_DOMAIN_PENDING_MESSAGE, sendable: false })
    expect(checked.lastCheckedAt).not.toBeNull()
    const again = await platform.recheckDomain(d.id)
    expect(again.errorMessage).not.toMatch(/AmazonSESFullAccess|IAM/)
  })

  it('the pending text promises no timing it cannot keep and says what to do if it stays', () => {
    expect(MANAGED_DOMAIN_PENDING_MESSAGE).not.toMatch(/a minute or two/)
    expect(MANAGED_DOMAIN_PENDING_MESSAGE).toMatch(/support/i)
  })

  it('receiving only sets the flag (MX shows); delete only removes the row', async () => {
    const { platform, ses, domains } = setup()
    ses.existingDomain('kindred.test')
    const d = await platform.addDomain('kindred.test', 'u1')
    await platform.refreshDomain(d.id)
    const out = await platform.setDomainReceiving(d.id, true, 'https://os.example')
    expect(out.receivingError).toBeNull()
    expect(out.domain.records.some((r) => r.purpose === 'inbound_mx')).toBe(true)
    expect(await platform.syncReceiving()).toBeNull()
    await platform.deleteDomain(d.id)
    expect(domains.size).toBe(0)
    expect(ses.calls.filter((c) => PROVISIONING.includes(c))).toEqual([])
  })

  it('senders: the first on a company domain becomes the default; another domain is refused (D8)', async () => {
    const { platform, owlery, ses } = setup()
    ses.existingDomain('kindred.test')
    const d = await platform.addDomain('kindred.test', 'u1')
    await platform.refreshDomain(d.id)
    await platform.addSender({ address: 'hello@kindred.test', displayName: null }, 'u1')
    expect((await owlery.settings())!.emailFrom).toBe('hello@kindred.test')
    await expect(platform.addSender({ address: 'me@gmail.test', displayName: null }, 'u1')).rejects.toThrow(EmailPlatformError)
    await expect(platform.addSender({ address: 'me@gmail.test', displayName: null }, 'u1')).rejects.toThrow(/company’s own domains/)
  })

  it('a bought domain (managed-domains DM5) is added with receiving on, once', async () => {
    const { platform, ses, domains } = setup()
    const first = await platform.addBoughtDomain('acme.eu')
    expect(first).toMatchObject({ added: true })
    expect([...domains.values()]).toEqual([
      expect.objectContaining({ name: 'acme.eu', receiving: true, createdBy: 'domains', errorMessage: MANAGED_DOMAIN_PENDING_MESSAGE }),
    ])
    expect(await platform.addBoughtDomain('ACME.eu')).toMatchObject({ added: false })
    expect(domains.size).toBe(1)
    expect(ses.calls.filter((c) => PROVISIONING.includes(c))).toEqual([])
  })

  it('outside managed mode a bought domain is refused in plain words (its records live in our zone)', async () => {
    const owlery = new OwleryService({
      store: new InMemoryOwleryStore(),
      key: () => owlerySealKey('k'),
      ses: new FakeSes().factory,
      sns: new FakeSns().factory,
      log: new InMemoryMailLog(),
      managed: () => null,
      hostedMailDomain: async () => null,
    })
    const platform = new EmailPlatform({ ...(setup().platform as unknown as { deps: object }).deps, owlery } as never)
    await expect(platform.addBoughtDomain('acme.eu')).rejects.toThrow(/eigenEnterprise Mail/)
  })

  it('a domain saved under an earlier SES account follows the account mail runs on now: its region, DKIM and MX', async () => {
    // os.cerberusblue.com, 2026-12-04: added on own SES in eu-central-1, then moved to eigenEnterprise Mail in eu-north-1.
    // The row kept the old region and DKIM tokens, so the page asked for the old account's MX.
    const { platform, ses, domains } = setup()
    const old = await (platform as unknown as { deps: { store: EmailStore } }).deps.store.insertDomain({
      name: 'kindred.test',
      region: 'us-west-2',
      status: 'SUCCESS',
      dkimStatus: 'SUCCESS',
      mailFromStatus: 'SUCCESS',
      dkimTokens: ['old1', 'old2', 'old3'],
      mailFromDomain: null,
      isVerifying: false,
      receiving: true,
    } as Partial<DomainRow> as never)
    ses.existingDomain('kindred.test', { dkimTokens: ['new1', 'new2', 'new3'], mailFromDomain: 'mail.kindred.test' })

    const [seen] = await platform.listDomains()
    expect(seen.region).toBe(MANAGED.region)
    expect(seen.records.find((r) => r.purpose === 'inbound_mx')?.value).toBe(`inbound-smtp.${MANAGED.region}.amazonaws.com`)
    expect(seen.records.find((r) => r.purpose === 'mail_from_mx')?.value).toBe(`feedback-smtp.${MANAGED.region}.amazonses.com`)
    expect(seen.records.filter((r) => r.purpose === 'dkim').map((r) => r.value)).toEqual([
      'new1.dkim.amazonses.com', 'new2.dkim.amazonses.com', 'new3.dkim.amazonses.com',
    ])
    // The stored row follows too, so every other reader (exports, the fleet report) sees the same truth.
    expect(domains.get(old.id)).toMatchObject({ region: MANAGED.region, dkimTokens: ['new1', 'new2', 'new3'] })
    expect((await platform.getDomain(old.id))!.records.find((r) => r.purpose === 'inbound_mx')?.value).toBe(
      `inbound-smtp.${MANAGED.region}.amazonaws.com`,
    )
  })

  it('suppression removal names the tenant', async () => {
    const { platform, ses, removed } = setup()
    await platform.unsuppress('x@y.test')
    expect(ses.unsuppressedTenants).toEqual(['ee-box1'])
    expect(removed).toEqual(['x@y.test'])
  })

  it('events webhook: only the env topic; its confirmation works without stored settings', async () => {
    const { platform, fetched } = setup()
    const confirm = { Type: 'SubscriptionConfirmation', SubscribeURL: 'https://sns.eu-central-1.amazonaws.com/?Action=ConfirmSubscription', Message: '' }
    expect((await platform.handleSnsMessage({ ...confirm, TopicArn: 'arn:aws:sns:eu-central-1:1:other' } as never)).status).toBe(403)
    const ok = await platform.handleSnsMessage({ ...confirm, TopicArn: MANAGED.eventsTopicArn } as never)
    expect(ok).toEqual({ status: 200, body: { ok: true, confirmed: true } })
    expect(fetched).toHaveLength(1)
  })
})

describe('EmailPlatform: the hosted address’s mail domain (plan/hosted-address.md H4)', () => {
  const HOSTED = 'acme.eigenenterprise.app'

  it('adds it as a managed mail domain with receiving (the cloud writes every record), once', async () => {
    const { platform, domains, ses } = setup()
    const first = await platform.useHostedDomain(HOSTED, 'u1')
    expect(first).toMatchObject({ added: true, sender: null, domain: { name: HOSTED, sendable: false } })
    expect([...domains.values()]).toEqual([
      expect.objectContaining({ name: HOSTED, receiving: true, createdBy: HOSTED_DOMAIN_CREATOR }),
    ])
    expect(await platform.useHostedDomain(HOSTED.toUpperCase(), 'u1')).toMatchObject({ added: false })
    expect(domains.size).toBe(1)
    expect(ses.calls.filter((c) => PROVISIONING.includes(c))).toEqual([])
  })

  it('once Amazon verified it, hello@ becomes a sender and the default sender', async () => {
    const { platform, owlery, ses, senders } = setup()
    ses.existingDomain(HOSTED)
    const d = (await platform.useHostedDomain(HOSTED, 'u1')).domain
    await platform.refreshDomain(d.id)
    const used = await platform.useHostedDomain(HOSTED, 'u1')
    expect(used.sender).toEqual({ address: `hello@${HOSTED}`, isDefault: true })
    expect(senders).toEqual([expect.objectContaining({ address: `hello@${HOSTED}`, domainId: d.id })])
    expect((await owlery.settings())!.emailFrom).toBe(`hello@${HOSTED}`)
  })

  it('still verifying when used: the background check adds hello@ as the default sender when it turns verified', async () => {
    const { platform, owlery, ses, senders } = setup()
    const d = (await platform.useHostedDomain(HOSTED, 'u1')).domain
    expect((await owlery.settings())!.emailFrom).toBe('')
    ses.existingDomain(HOSTED)
    await platform.refreshDomain(d.id)
    expect(senders.map((s) => s.address)).toEqual([`hello@${HOSTED}`])
    expect((await owlery.settings())!.emailFrom).toBe(`hello@${HOSTED}`)
    // A later check of a domain that already was verified adds nothing again.
    await platform.refreshDomain(d.id)
    expect(senders).toHaveLength(1)
  })

  it('the background step keeps a default sender the owner chose in the meantime', async () => {
    const { platform, owlery, ses } = setup()
    const d = (await platform.useHostedDomain(HOSTED, 'u1')).domain
    await owlery.setDefaultSender('hi@kindred.test', 'u1')
    ses.existingDomain(HOSTED)
    await platform.refreshDomain(d.id)
    expect((await owlery.settings())!.emailFrom).toBe('hi@kindred.test')
  })

  it('a verified domain someone else added is not touched by the background step', async () => {
    const { platform, owlery, ses, senders } = setup()
    ses.existingDomain('kindred.test')
    const d = await platform.addDomain('kindred.test', 'u1')
    await platform.refreshDomain(d.id)
    expect(senders).toEqual([])
    expect((await owlery.settings())!.emailFrom).toBe('')
  })

  it('outside managed mode it is refused in plain words', async () => {
    const owlery = new OwleryService({
      store: new InMemoryOwleryStore(),
      key: () => owlerySealKey('k'),
      ses: new FakeSes().factory,
      sns: new FakeSns().factory,
      log: new InMemoryMailLog(),
      managed: () => null,
      hostedMailDomain: async () => null,
    })
    const platform = new EmailPlatform({ ...(setup().platform as unknown as { deps: object }).deps, owlery } as never)
    await expect(platform.useHostedDomain(HOSTED, 'u1')).rejects.toThrow(/eigenEnterprise Mail/)
  })
})
