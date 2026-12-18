import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { HostedMailUse, MailDomain } from '../../../../contracts/sdk/official'
import type { DomainsList } from '../../../../contracts/sdk/official/published/domains/domains'
import type { BoughtDomain } from '$lib/domains/contract'
import type { ToolContext, ToolDescriptor } from '$lib/kernel/types'
import {
  bindCoreOfficialHost,
  bindCorePageHost,
  officialSdkHosting,
  type HostingEe as DomainsEe,
} from '$lib/module-host/official-sdk'
import { DomainsApiError } from '$lib/server/domains/client'
import { SubstrateError, SubstrateUnavailableError, type EeStatus } from '$lib/server/ee/client'
import { domainsBundleTools, DOMAINS_DNS_TTL_MS, setDns, type DnsResolver } from './domains-bundle-fixture'
import { bindTestReaderLocale } from '../../../../contracts/sdk/official/test-kernel'

vi.mock('node:dns/promises', async () => (await import('./domains-bundle-fixture')).dnsModule)

/**
 * The domains module's tools (its verified bundle: hikaru90/ee-mod-domains, pinned in
 * modules.lock.json) wired to the core's real hosting service (ctx.hosting: ee's targets,
 * requireHuman) over a fake ee and a fake DNS: the module and the core it reaches through the SDK,
 * together. Kept in the core because it runs the core's side for real.
 */
beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() })
  bindCoreOfficialHost()
  bindCorePageHost({ registry: {} as never })
  // Module server text is written in the reader's language (coreApi 1.12.0); the core binds it with the page host.
  bindTestReaderLocale('en')
})

const human: ToolContext = {
  principal: { id: 'owner-1', kind: 'human', roles: ['admin'] },
  requestId: 'r1',
}
const agent: ToolContext = {
  principal: { id: 'orchestrator', kind: 'agent', roles: ['admin', 'agent'] },
  requestId: 'r2',
}

const BOX = '159.195.209.90'

class Ee implements DomainsEe {
  calls: Array<{ verb: string; input: unknown }> = []
  unavailable = false
  broken = false
  status_: EeStatus = {
    appliedRev: 'x',
    desiredRev: 'x',
    lastReconcileError: null,
    settings: {
      consoleHost: 'one.eigenenterprise.app',
      publicHost: null,
      acmeEmail: null,
      callsHost: 'rtc.one.eigenenterprise.app',
      rtcNodeIp: BOX,
    } as EeStatus['settings'],
    hostedAddress: null,
    routes: [
      { host: 'one.eigenenterprise.app', workload: 'os' },
      { host: 'rtc.one.eigenenterprise.app', workload: 'livekit' },
      { host: 'eigenenterprise.app', workload: 'eigen-enterprise-website' },
    ],
    certificates: [
      {
        host: 'eigenenterprise.app',
        state: 'failing',
        lastError: 'NXDOMAIN',
        nextRetryAt: '2026-11-22T10:00:00Z',
        notAfter: null,
      },
    ],
    claims: [
      {
        host: 'eigenenterprise.app',
        verified: true,
        txtName: '_ee-verify.eigenenterprise.app',
        txtValue: 'tok-1',
      },
    ],
    workloads: [
      {
        name: 'eigen-enterprise-website',
        tier: 'app',
        source: { kind: 'release' },
        deploy: { auto: false },
        contract: null,
        secrets: [],
        declaredSecrets: [],
        live: null,
        lastError: null,
      },
      {
        name: 'livekit',
        tier: 'system',
        source: { kind: 'release' },
        deploy: { auto: false },
        contract: null,
        secrets: [],
        declaredSecrets: [],
        live: null,
        lastError: null,
      },
    ],
    events: [],
  }
  async status() {
    if (this.unavailable) throw new SubstrateUnavailableError('ENOENT')
    if (this.broken) throw new SubstrateError(500, 'reconcile lock held')
    return this.status_
  }
  async addDomain(i: Parameters<DomainsEe['addDomain']>[0]) {
    this.calls.push({ verb: 'addDomain', input: i })
    return { rev: 'r', reconcileError: null, replaced: 'eigen-enterprise-website' }
  }
  async removeDomain(i: { host: string; author: string }) {
    this.calls.push({ verb: 'removeDomain', input: i })
    return { rev: 'r', reconcileError: null }
  }
  async setDomainHttp(i: { host: string; allow: boolean; author: string }) {
    this.calls.push({ verb: 'setDomainHttp', input: i })
    return { rev: 'r', reconcileError: null }
  }
  async retryCertificate(host: string, author: string) {
    this.calls.push({ verb: 'retryCertificate', input: { host, author } })
    return { host, reloaded: true as const }
  }
}

/** DNS in memory: A answers per name; everything else has no records. */
function fakeDns(a: Record<string, string[]>) {
  const lookups: string[] = []
  const none = () => Promise.reject(Object.assign(new Error('nodata'), { code: 'ENODATA' }))
  const r: DnsResolver = {
    resolve4: async (n) => {
      lookups.push(`A ${n}`)
      return a[n] ?? none()
    },
    resolve6: none,
    resolveCname: none,
    resolveTxt: async (n) => {
      lookups.push(`TXT ${n}`)
      return n === '_ee-verify.eigenenterprise.app' ? [['tok-1']] : none()
    },
    resolveMx: async (n) => {
      lookups.push(`MX ${n}`)
      return n === 'eigenenterprise.app'
        ? [{ exchange: 'inbound-smtp.eu-central-1.amazonaws.com', priority: 10 }]
        : none()
    },
  }
  return { r, lookups }
}

const mail: MailDomain[] = [
  {
    name: 'eigenenterprise.app',
    sendable: true,
    receiving: true,
    records: [
      {
        purpose: 'inbound_mx',
        type: 'MX',
        name: 'eigenenterprise.app',
        value: 'inbound-smtp.eu-central-1.amazonaws.com',
        priority: 10,
      },
      {
        purpose: 'dkim',
        type: 'TXT',
        name: 'ee._domainkey.eigenenterprise.app',
        value: null,
        priority: null,
      },
    ],
  },
]

const boughtDomain = (name: string): BoughtDomain => ({
  name,
  state: 'active',
  error: null,
  renewsAt: '2027-11-18T00:00:00.000Z',
  autoRenew: true,
})

async function tools(
  o: {
    ee?: Ee
    mail?: MailDomain[] | (() => Promise<MailDomain[]>)
    bought?: BoughtDomain[] | (() => Promise<BoughtDomain[]>)
    dns?: Record<string, string[]>
    hostedMail?: (mailDomain: string, by: string) => Promise<HostedMailUse>
  } = {},
) {
  const used: Array<{ mailDomain: string; by: string }> = []
  const ee = o.ee ?? new Ee()
  const dns = fakeDns(
    o.dns ?? {
      'eigenenterprise.app': [BOX],
      'one.eigenenterprise.app': [BOX],
      'rtc.one.eigenenterprise.app': ['1.1.1.1'],
    },
  )
  // Fresh DNS answers: the bundle's cache (a minute, on Date.now) holds nothing from an earlier spec.
  vi.setSystemTime(Date.now() + DOMAINS_DNS_TTL_MS + 1)
  setDns(dns.r)
  const list = await domainsBundleTools({
    hosting: officialSdkHosting(ee),
    mail: typeof o.mail === 'function' ? o.mail : async () => (o.mail as MailDomain[]) ?? mail,
    bought:
      typeof o.bought === 'function'
        ? o.bought
        : async () =>
            (o.bought as BoughtDomain[] | undefined) ?? [
              boughtDomain('eigenenterprise.app'),
              boughtDomain('kindred.digital'),
            ],
    hostedMail:
      o.hostedMail ??
      (async (mailDomain, who) => {
        used.push({ mailDomain, by: who })
        return { added: true, ready: false, sender: null }
      }),
  })
  const by = new Map(list.map((d) => [d.name, d] as [string, ToolDescriptor]))
  return { ee, dns, by, used, tick: (ms: number) => vi.setSystemTime(Date.now() + ms) }
}

describe('domains.list: domain → hostnames → what each shows → records → certificate', () => {
  it('groups hosts under their registrable domain, apex first, bought ones marked', async () => {
    const { by } = await tools()
    const out = (await by.get('domains.list')!.handler(agent, {})) as DomainsList
    expect(out.managed).toBe(true)
    expect(out.domains.map((d) => [d.name, d.source, d.hosts.map((h) => h.host)])).toEqual([
      [
        'eigenenterprise.app',
        'bought',
        ['eigenenterprise.app', 'one.eigenenterprise.app', 'rtc.one.eigenenterprise.app'],
      ],
      ['kindred.digital', 'bought', []],
    ])
    expect(out.domains[0]!.bought).toEqual({
      state: 'active',
      error: null,
      renewsAt: '2027-11-18T00:00:00.000Z',
      autoRenew: true,
    })
    expect(out.errors).toEqual([])
  })

  it('lists the apps a host can show (ee app workloads only)', async () => {
    const { by } = await tools()
    const out = (await by.get('domains.list')!.handler(agent, {})) as DomainsList
    expect(out.apps).toEqual(['eigen-enterprise-website'])
  })

  it('each host: what it shows, email, records with what DNS says, claim, certificate', async () => {
    const { by } = await tools()
    const out = (await by.get('domains.list')!.handler(agent, {})) as DomainsList
    const [apex, consoleHost, calls] = out.domains[0]!.hosts
    expect(apex).toMatchObject({
      shows: { kind: 'app', app: 'eigen-enterprise-website' },
      email: { sending: true, receiving: true },
      claim: { verified: true },
      certificate: { state: 'failing', lastError: 'NXDOMAIN' },
    })
    expect(apex!.records.map((r) => [r.purpose, r.type, r.name, r.value, r.status])).toEqual([
      ['web', 'A', 'eigenenterprise.app', BOX, 'ok'],
      ['claim', 'TXT', '_ee-verify.eigenenterprise.app', 'tok-1', 'ok'],
      [
        'mail_inbound_mx',
        'MX',
        'eigenenterprise.app',
        'inbound-smtp.eu-central-1.amazonaws.com',
        'ok',
      ],
    ])
    expect(consoleHost).toMatchObject({
      shows: { kind: 'console' },
      email: null,
      claim: null,
      certificate: null,
    })
    expect(calls!.shows).toEqual({ kind: 'calls' })
    expect(calls!.records).toEqual([
      expect.objectContaining({
        purpose: 'calls',
        type: 'A',
        value: BOX,
        status: 'wrong',
        observed: ['1.1.1.1'],
      }),
    ])
  })

  it('no public address on record: loud, no record invented', async () => {
    const ee = new Ee()
    ee.status_ = {
      ...ee.status_,
      settings: { ...ee.status_.settings, rtcNodeIp: null } as EeStatus['settings'],
    }
    const { by } = await tools({ ee })
    await expect(by.get('domains.list')!.handler(agent, {})).rejects.toMatchObject({
      code: 'not_configured',
    })
  })

  it('not under ee: managed:false, mail domains still listed (nothing shown, mail records only)', async () => {
    const ee = new Ee()
    ee.unavailable = true
    const { by } = await tools({ ee, bought: [] })
    const out = (await by.get('domains.list')!.handler(agent, {})) as DomainsList
    expect(out).toMatchObject({
      managed: false,
      reason: expect.stringMatching(/not running under ee/),
    })
    expect(out.domains[0]!.hosts).toEqual([
      expect.objectContaining({
        host: 'eigenenterprise.app',
        shows: { kind: 'nothing' },
        certificate: null,
      }),
    ])
    expect(out.domains[0]!.hosts[0]!.records.map((r) => r.purpose)).toEqual(['mail_inbound_mx'])
  })
})

describe('domains.list: a failed source is loud but local', () => {
  it('the control plane fails: ee hosts and mail still listed, the failure in errors[]', async () => {
    const { by } = await tools({
      bought: async () => {
        throw new DomainsApiError(502, 'The domain service failed (HTTP 503).')
      },
    })
    const out = (await by.get('domains.list')!.handler(agent, {})) as DomainsList
    expect(out.managed).toBe(true)
    expect(out.domains.map((d) => [d.name, d.source])).toEqual([
      ['eigenenterprise.app', 'connected'],
    ])
    expect(out.errors).toEqual([
      expect.objectContaining({
        source: 'bought',
        error: 'The domain service failed (HTTP 503).',
        agent: expect.objectContaining({ tool: 'domains.list', code: 'DomainsApiError' }),
      }),
    ])
  })

  it('ee status fails: bought + mail domains still listed, the failure in errors[]', async () => {
    const ee = new Ee()
    ee.broken = true
    const { by } = await tools({ ee })
    const out = (await by.get('domains.list')!.handler(agent, {})) as DomainsList
    expect(out.domains.map((d) => [d.name, d.hosts.map((h) => h.host)])).toEqual([
      ['eigenenterprise.app', ['eigenenterprise.app']],
      ['kindred.digital', []],
    ])
    expect(out.apps).toEqual([])
    expect(out.errors).toEqual([
      expect.objectContaining({
        source: 'server',
        error: expect.stringMatching(/deploy agent could not read the server status/),
      }),
    ])
  })

  it('mail domains fail: the rest listed, the failure in errors[]', async () => {
    const { by } = await tools({
      mail: async () => {
        throw new Error('db down')
      },
    })
    const out = (await by.get('domains.list')!.handler(agent, {})) as DomainsList
    expect(out.domains[0]!.hosts[0]!.email).toBeNull()
    expect(out.errors.map((e) => e.source)).toEqual(['mail'])
    expect(out.errors[0]!.agent.cause).toMatch(/db down/)
  })
})

describe('domains.recheck', () => {
  it('forgets the host’s cached answers and looks again', async () => {
    const { by, dns } = await tools()
    await by.get('domains.list')!.handler(agent, {})
    const before = dns.lookups.length
    await by.get('domains.list')!.handler(agent, {})
    expect(dns.lookups.length).toBe(before) // cached
    const out = (await by
      .get('domains.recheck')!
      .handler(agent, { host: 'eigenenterprise.app' })) as { host: { host: string } }
    expect(out.host.host).toBe('eigenenterprise.app')
    expect(dns.lookups.slice(before)).toEqual([
      'A eigenenterprise.app',
      'TXT _ee-verify.eigenenterprise.app',
      'MX eigenenterprise.app',
    ])
  })

  it('a host the company does not use: plain words', async () => {
    const { by } = await tools()
    await expect(
      by.get('domains.recheck')!.handler(agent, { host: 'other.example.com' }),
    ).rejects.toThrow("other.example.com is not one of this company's hostnames.")
  })
})

describe('changes are a human’s own act (D11)', () => {
  it.each([
    ['domains.set_target', { host: 'www.eigenenterprise.app', shows: { kind: 'site' } }],
    ['domains.remove', { host: 'eigenenterprise.app' }],
    ['domains.retry_certificate', { host: 'eigenenterprise.app' }],
    ['domains.set_https_only', { host: 'eigenenterprise.app', httpsOnly: false }],
  ])('%s refuses the agent before ee is touched', async (name, input) => {
    const { by, ee } = await tools()
    await expect(by.get(name)!.handler(agent, input)).rejects.toMatchObject({
      code: 'permission_denied',
    })
    expect(ee.calls).toEqual([])
  })

  it('set_target: the company website takes the app’s host, the answer says what it showed before', async () => {
    const { by, ee } = await tools()
    const out = await by
      .get('domains.set_target')!
      .handler(human, { host: 'EigenEnterprise.app', shows: { kind: 'site' } })
    expect(ee.calls).toEqual([
      {
        verb: 'addDomain',
        input: {
          host: 'eigenenterprise.app',
          workload: 'os',
          role: 'public',
          author: 'human:owner-1',
        },
      },
    ])
    expect(out).toMatchObject({
      replaced: 'eigen-enterprise-website',
      message:
        'eigenenterprise.app now shows the company website instead of the app eigen-enterprise-website.',
    })
    expect(by.get('domains.set_target')!.activity!({ host: 'eigenenterprise.app' }, out)).toBe(
      'eigenenterprise.app now shows the company website instead of the app eigen-enterprise-website.',
    )
  })

  it('set_target refuses calls as a target (it follows the console host)', async () => {
    const { by } = await tools()
    expect(
      by
        .get('domains.set_target')!
        .inputSchema.safeParse({ host: 'a.example.com', shows: { kind: 'calls' } }).success,
    ).toBe(false)
  })

  it('retry_certificate asks ee for that host', async () => {
    const { by, ee } = await tools()
    await by.get('domains.retry_certificate')!.handler(human, { host: 'eigenenterprise.app' })
    expect(ee.calls).toEqual([
      { verb: 'retryCertificate', input: { host: 'eigenenterprise.app', author: 'human:owner-1' } },
    ])
  })
})

/** A company hosted on our cloud: console at acme.eigenenterprise.app, its free address declared by ee. */
function hostedEe(publicHost: string | null = 'www.acme.eigenenterprise.app'): Ee {
  const ee = new Ee()
  ee.status_ = {
    ...ee.status_,
    settings: {
      consoleHost: 'acme.eigenenterprise.app',
      publicHost,
      acmeEmail: null,
      callsHost: 'rtc.acme.eigenenterprise.app',
      rtcNodeIp: BOX,
    } as EeStatus['settings'],
    hostedAddress: { mailDomain: 'acme.eigenenterprise.app', siteHost: 'www.acme.eigenenterprise.app' },
    routes: [
      { host: 'acme.eigenenterprise.app', workload: 'os' },
      { host: 'rtc.acme.eigenenterprise.app', workload: 'livekit' },
      ...(publicHost ? [{ host: publicHost, workload: 'os' }] : []),
    ],
    certificates: [],
    claims: null,
  }
  return ee
}

const hostedMailDomain = (sendable: boolean): MailDomain => ({
  name: 'acme.eigenenterprise.app',
  sendable,
  receiving: true,
  records: [],
})

describe('the free hosted address (plan/hosted-address.md §1)', () => {
  it('domains.list groups the hosted names as their own domain, not under eigenenterprise.app', async () => {
    const { by } = await tools({ ee: hostedEe(), mail: [], bought: [] })
    const out = (await by.get('domains.list')!.handler(agent, {})) as DomainsList
    expect(out.domains.map((d) => [d.name, d.source, d.hosts.map((h) => h.host)])).toEqual([
      [
        'acme.eigenenterprise.app',
        'hosted',
        ['acme.eigenenterprise.app', 'rtc.acme.eigenenterprise.app', 'www.acme.eigenenterprise.app'],
      ],
    ])
  })

  it('domains.list shows the free address and its state: mail unused, website live', async () => {
    const { by } = await tools({ ee: hostedEe(), mail: [], bought: [] })
    const out = (await by.get('domains.list')!.handler(agent, {})) as DomainsList
    expect(out.hosted).toEqual({
      mailDomain: 'acme.eigenenterprise.app',
      siteHost: 'www.acme.eigenenterprise.app',
      mail: 'unused',
      site: 'live',
    })
  })

  it.each([
    [hostedMailDomain(false), 'verifying'],
    [hostedMailDomain(true), 'ready'],
  ] as const)('mail on the free address: %o is %s', async (m, state) => {
    const { by } = await tools({ ee: hostedEe(), mail: [m], bought: [] })
    const out = (await by.get('domains.list')!.handler(agent, {})) as DomainsList
    expect(out.hosted?.mail).toBe(state)
  })

  it('website: waiting until ee applies it; an own domain the owner connected wins', async () => {
    const waiting = (await (await tools({ ee: hostedEe(null), mail: [], bought: [] }))
      .by.get('domains.list')!
      .handler(agent, {})) as DomainsList
    expect(waiting.hosted?.site).toBe('waiting')
    const own = (await (await tools({ ee: hostedEe('www.acme.test'), mail: [], bought: [] }))
      .by.get('domains.list')!
      .handler(agent, {})) as DomainsList
    expect(own.hosted?.site).toBe('own_domain')
  })

  it('no hosted address (self-hosted, or not under ee): hosted is null', async () => {
    expect(((await (await tools()).by.get('domains.list')!.handler(agent, {})) as DomainsList).hosted).toBeNull()
    const ee = new Ee()
    ee.unavailable = true
    expect(
      ((await (await tools({ ee })).by.get('domains.list')!.handler(agent, {})) as DomainsList).hosted,
    ).toBeNull()
  })

  it('domains.use_hosted_address adds the declared mail domain for the caller, and says what happens next', async () => {
    const { by, used } = await tools({ ee: hostedEe(), mail: [], bought: [] })
    const tool = by.get('domains.use_hosted_address')!
    const out = await tool.handler(human, {})
    expect(used).toEqual([{ mailDomain: 'acme.eigenenterprise.app', by: 'owner-1' }])
    expect(out).toEqual({
      mailDomain: 'acme.eigenenterprise.app',
      siteHost: 'www.acme.eigenenterprise.app',
      added: true,
      mail: 'verifying',
      sender: null,
      message:
        'acme.eigenenterprise.app is being set up for email. hello@acme.eigenenterprise.app becomes the default sender as soon as it is verified, usually within a few minutes.',
    })
    expect(tool.activity!({}, out)).toBe('Used the free address acme.eigenenterprise.app for email')
    expect(tool.permission).toEqual({ roles: ['admin'] })
  })

  it('verified already: the answer names the default sender', async () => {
    const { by } = await tools({
      ee: hostedEe(),
      hostedMail: async () => ({
        added: false,
        ready: true,
        sender: { address: 'hello@acme.eigenenterprise.app', isDefault: true },
      }),
    })
    expect(await by.get('domains.use_hosted_address')!.handler(human, {})).toMatchObject({
      mail: 'ready',
      sender: 'hello@acme.eigenenterprise.app',
      message:
        'Email now goes out from hello@acme.eigenenterprise.app, the default sender (sign-in codes too).',
    })
  })

  it('refused without a hosted address, before anything is added', async () => {
    const { by, used } = await tools()
    await expect(by.get('domains.use_hosted_address')!.handler(human, {})).rejects.toMatchObject({
      code: 'not_configured',
      message: expect.stringMatching(/no free eigenenterprise\.app address.*Buy a domain or connect one/s),
    })
    const ee = new Ee()
    ee.unavailable = true
    await expect(
      (await tools({ ee })).by.get('domains.use_hosted_address')!.handler(human, {}),
    ).rejects.toMatchObject({ code: 'not_configured' })
    expect(used).toEqual([])
  })

  it('takes no input: the address is always the one ee declares', async () => {
    const { by } = await tools()
    expect(
      by.get('domains.use_hosted_address')!.inputSchema.safeParse({ mailDomain: 'other.eigenenterprise.app' }).success,
    ).toBe(false)
  })
})

describe('domains.set_https_only: the company chooses for its website and apps', () => {
  const app = 'eigenenterprise.app'
  const set = async (ee: Ee, input: { host: string; httpsOnly: boolean }) =>
    (await tools({ ee })).by.get('domains.set_https_only')!.handler(human, input)

  it('allows HTTP for an app, and says so', async () => {
    const ee = new Ee()
    expect(await set(ee, { host: app, httpsOnly: false })).toEqual({
      host: app,
      httpsOnly: false,
      changed: true,
      reconcileError: null,
      message: `${app} now also answers on HTTP, without encryption.`,
    })
    expect(ee.calls).toEqual([
      { verb: 'setDomainHttp', input: { host: app, allow: true, author: expect.any(String) } },
    ])
  })

  it('goes back to HTTPS only; already set makes no change; domains.list shows the choice', async () => {
    const ee = new Ee()
    expect(await set(ee, { host: app, httpsOnly: true })).toMatchObject({ changed: false })
    expect(ee.calls).toEqual([])
    ee.status_ = {
      ...ee.status_,
      routes: ee.status_.routes.map((r) => (r.host === app ? { ...r, allowHttp: true } : r)),
    }
    const list = (await (await tools({ ee })).by.get('domains.list')!.handler(agent, {})) as DomainsList
    expect(list.domains[0]!.hosts.map((h) => [h.host, h.httpsOnly])).toEqual([
      [app, false],
      ['one.eigenenterprise.app', true],
      ['rtc.one.eigenenterprise.app', true],
    ])
    expect(await set(ee, { host: app, httpsOnly: true })).toMatchObject({ changed: true, httpsOnly: true })
  })

  it('the console and calls are always HTTPS only; a host the server does not serve is refused', async () => {
    const ee = new Ee()
    for (const host of ['one.eigenenterprise.app', 'rtc.one.eigenenterprise.app']) {
      await expect(set(ee, { host, httpsOnly: false })).rejects.toThrow(/always HTTPS only/)
    }
    await expect(set(ee, { host: 'x.example.com', httpsOnly: false })).rejects.toThrow(/shows nothing/)
    expect(ee.calls).toEqual([])
  })
})
