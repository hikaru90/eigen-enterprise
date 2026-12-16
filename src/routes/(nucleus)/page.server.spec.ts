import { beforeEach, describe, expect, it, vi } from 'vitest'

const { authDbMock, getDbMock, isCompanyProviderReadyMock, isByokUiEnabledMock } = vi.hoisted(() => ({
  authDbMock: {},
  getDbMock: vi.fn(),
  isCompanyProviderReadyMock: vi.fn(),
  isByokUiEnabledMock: vi.fn(),
}))

vi.mock('$lib/server/db/auth-db', () => ({ authDb: authDbMock }))
vi.mock('$lib/server/db', () => ({ getDb: getDbMock }))
vi.mock('$lib/server/llm/provider-ready', () => ({
  isCompanyProviderReady: isCompanyProviderReadyMock,
}))
vi.mock('$lib/server/settings/byok-ui', () => ({ isByokUiEnabled: isByokUiEnabledMock }))
const { roleMock, completeWelcomeMock, setAccountNameMock, mailConfiguredMock } = vi.hoisted(() => ({
  roleMock: vi.fn(async (): Promise<'owner' | 'admin' | 'member'> => 'owner'),
  completeWelcomeMock: vi.fn(async () => {}),
  setAccountNameMock: vi.fn(async () => {}),
  mailConfiguredMock: vi.fn(async () => true),
}))
vi.mock('$lib/server/auth/user-role', () => ({
  getUserRole: roleMock,
  isAdminRole: (r: string | null) => r === 'owner' || r === 'admin',
}))
const invitedMock = vi.hoisted(() => vi.fn(async () => true))
vi.mock('$lib/server/members/joined', async (orig) => ({
  ...(await orig<typeof import('$lib/server/members/joined')>()),
  joinedTheCompany: invitedMock,
}))
const { loadAiCreditMock } = vi.hoisted(() => ({ loadAiCreditMock: vi.fn(async (): Promise<unknown> => null) }))
vi.mock('$lib/server/settings/ai-monthly-limit-page', () => ({ loadAiCredit: loadAiCreditMock }))
const { slotSourceMock } = vi.hoisted(() => ({ slotSourceMock: vi.fn(async (): Promise<'eigeninference' | 'byok'> => 'eigeninference') }))
vi.mock('$lib/server/llm/slots', () => ({ companySlotSource: slotSourceMock }))
vi.mock('$lib/server/onboarding/welcome', () => ({
  completeWelcomeOnboarding: completeWelcomeMock,
  setAccountName: setAccountNameMock,
}))
const onboardingFactsMock = vi.hoisted(() => vi.fn())
vi.mock('$lib/server/onboarding/assisted', () => ({ onboardingFactsFor: onboardingFactsMock }))
vi.mock('$lib/server/mail', () => ({ companyMail: () => ({ isConfigured: mailConfiguredMock }) }))
const { managedMailMock, domainsConfigMock } = vi.hoisted(() => ({
  managedMailMock: vi.fn((): unknown => null),
  domainsConfigMock: vi.fn((): unknown => null),
}))
vi.mock('$lib/server/mail/managed-env', () => ({ managedMailFromEnv: managedMailMock }))
vi.mock('$lib/server/domains/env', () => ({ domainsFromEnv: domainsConfigMock }))
const hostedMock = vi.hoisted(() => vi.fn(async (): Promise<unknown> => null))
vi.mock('$lib/server/ee/hosted-address', () => ({ readHostedAddress: hostedMock }))
vi.mock('$lib/server/domains/registrant-defaults', () => ({
  registrantDefaults: async (u: { email: string }) => ({ firstName: 'Ada', lastName: '', organization: 'Acme', email: u.email }),
}))

const loadDashboardMock = vi.hoisted(() =>
  vi.fn(async () => ({ overview: { modules: [], actions: [], approvals: [] }, backup: null, update: null })),
)
vi.mock('$lib/server/overview/dashboard', () => ({ loadDashboard: loadDashboardMock }))
// The product signals notice is the traces module's embed (its own spec: modules/traces/embeds/signals-notice).
const loadEmbedMock = vi.hoisted(() => vi.fn(async (_event: unknown, name: string) => ({ embed: name })))
vi.mock('$lib/module-host/embed', () => ({ loadEmbed: loadEmbedMock }))
const { inviterIdMock, companyNameMock, orgChartRunMock } = vi.hoisted(() => ({
  inviterIdMock: vi.fn(async (): Promise<string | null> => 'owner'),
  companyNameMock: vi.fn(async () => 'Cerberus Blue'),
  orgChartRunMock: vi.fn(),
}))
vi.mock('$lib/server/onboarding/member-first-run', async (orig) => ({
  ...(await orig<typeof import('$lib/server/onboarding/member-first-run')>()),
  inviterIdFor: inviterIdMock,
}))
vi.mock('$lib/server/overview/sources', () => ({ foundingCompanyName: companyNameMock }))

/** Stand-in for event.fetch against GET /api/approvals/mode (built by another workstream). */
function modeFetch(res: { ok: boolean; body?: unknown }) {
  return vi.fn(async () => ({ ok: res.ok, status: res.ok ? 200 : 404, json: async () => res.body }))
}

import { KernelError } from '$lib/kernel/errors'
import { _dashboardDeps, actions, load } from './+page.server'
import { privacyOff } from '$lib/server/privacy/rule'

/** The owner/admin load also asks /api/approvals/mode: a default answer unless a test brings its own. */
function withFetch<T>(event: T): T {
  return { fetch: modeFetch({ ok: true, body: { mode: 'ask' } }), parent: async () => ({}), ...(event as object) } as T
}

function selectChain(row: Record<string, unknown> | undefined) {
  const chain: Record<string, unknown> = {}
  chain.select = () => chain
  chain.from = () => chain
  chain.where = () => chain
  chain.limit = () => Promise.resolve(row ? [row] : [])
  return chain
}

describe('nucleus page server load', () => {
  it('asks the owner (only the owner) to set up company email until it works', async () => {
    isCompanyProviderReadyMock.mockResolvedValue(true)
    getDbMock.mockReturnValue(selectChain({ welcomeCompletedAt: null }))
    authDbMock.select = () => selectChain({ accountKind: 'production' })
    roleMock.mockResolvedValue('owner')
    mailConfiguredMock.mockResolvedValue(false)
    const fetch = modeFetch({ ok: true, body: { mode: 'ask' } })
    expect(
      await load(withFetch({ parent: async () => ({}), locals: { user: { id: 'u1' } }, url: new URL('https://os.test/'), fetch } as never)),
    ).toMatchObject({ needsMail: true })
    mailConfiguredMock.mockResolvedValue(true)
    expect(
      await load(withFetch({ parent: async () => ({}), locals: { user: { id: 'u1' } }, url: new URL('https://os.test/'), fetch } as never)),
    ).toMatchObject({ needsMail: false })
    roleMock.mockResolvedValue('member')
    getDbMock.mockReturnValue(selectChain({ welcomeCompletedAt: new Date() }))
    mailConfiguredMock.mockResolvedValue(false)
    expect(
      await load(withFetch({ parent: async () => ({}), locals: { user: { id: 'u2' } }, url: new URL('https://os.test/') } as never)),
    ).toMatchObject({ needsMail: false })
  })

  beforeEach(() => {
    vi.clearAllMocks()
    isByokUiEnabledMock.mockReturnValue(true)
    authDbMock.select = () => selectChain({ accountKind: 'production', onboardingCompleted: false })
    getDbMock.mockReturnValue(selectChain({ welcomeCompletedAt: null }))
    onboardingFactsMock.mockResolvedValue({ website: 'not_started' })
    roleMock.mockResolvedValue('owner')
    mailConfiguredMock.mockResolvedValue(true)
    inviterIdMock.mockResolvedValue('owner')
    companyNameMock.mockResolvedValue('Cerberus Blue')
    orgChartRunMock.mockImplementation(async (_user: unknown, tool: string) => {
      if (tool === 'dashboard.inbox') return INBOX
      if (tool === 'dashboard.sections') return { hidden: ['drive'], order: [] }
      return ORG_CHART
    })
    _dashboardDeps.run = orgChartRunMock as never
    _dashboardDeps.privacy = privacyOff
  })
  const ORG_CHART = {
      people: [
        { id: 'owner', name: 'Olga Owner', image: null, kind: 'human', title: 'CEO' },
        { id: 'cw1', name: 'Mara', image: null, kind: 'coworker', title: null },
        { id: 'm1', name: 'Bea New', image: null, kind: 'human', title: null },
        { id: 'a1', name: 'Al', image: null, kind: 'human', title: null },
      ],
    }
  const INBOX = { messages: { unread: 0, conversations: [] }, coworkers: null, calls: null, today: null, email: null, drive: null, recap: null, security: null, failed: [] }

  it('a managed box asks for the domain and the sender too (no keys) until a sender exists; buying where EE_DOMAINS_* is set', async () => {
    isCompanyProviderReadyMock.mockResolvedValue(true)
    mailConfiguredMock.mockResolvedValue(false)
    managedMailMock.mockReturnValue({ tenant: 'ee-box1' })
    domainsConfigMock.mockReturnValue({ apiBase: 'https://cloud.test', token: 't' })
    const event = { parent: async () => ({}), locals: { user: { id: 'u1', email: 'ada@acme.test' } }, url: new URL('https://os.test/') } as never
    expect(await load(withFetch(event))).toMatchObject({
      needsMail: true,
      domainSetup: {
        managedMail: true,
        canBuy: true,
        registrant: { firstName: 'Ada', organization: 'Acme', email: 'ada@acme.test' },
      },
    })
    domainsConfigMock.mockReturnValue(null)
    expect(await load(withFetch(event))).toMatchObject({
      domainSetup: { managedMail: true, canBuy: false, registrant: null, hostedAddress: null },
    })
    mailConfiguredMock.mockResolvedValue(true)
    expect(await load(withFetch(event))).toMatchObject({ needsMail: false, domainSetup: null })
    managedMailMock.mockReturnValue(null)
  })

  it('a hosted box carries its free address into the Domain act (plan/hosted-address.md)', async () => {
    isCompanyProviderReadyMock.mockResolvedValue(true)
    mailConfiguredMock.mockResolvedValue(false)
    managedMailMock.mockReturnValue({ tenant: 'ee-box1' })
    const hosted = { mailDomain: 'acme.eigenenterprise.app', siteHost: 'www.acme.eigenenterprise.app' }
    hostedMock.mockResolvedValueOnce(hosted)
    const event = { locals: { user: { id: 'u1', email: 'ada@acme.test' } }, url: new URL('https://os.test/') } as never
    expect(await load(withFetch(event))).toMatchObject({ domainSetup: { hostedAddress: hosted } })
    managedMailMock.mockReturnValue(null)
  })

  it('a member who just joined gets the member first-run on `/` — no company onboarding, no provider setup, no redirect', async () => {
    roleMock.mockResolvedValue('member')
    isCompanyProviderReadyMock.mockResolvedValue(false)
    const result = await load(withFetch({ parent: async () => ({}), locals: { user: { id: 'm1', email: 'bea@x.test', name: 'Bea New', firstName: 'Bea' } }, url: new URL('https://os.test/') } as never))
    expect(result).toMatchObject({
      needsOnboarding: false,
      providerMissing: false,
      // The shell stays hidden while it runs (shellVisible reads showWelcome).
      showWelcome: true,
      dashboard: null,
      handoffAvailable: false,
      memberFirstRun: {
        firstName: 'Bea',
        companyName: 'Cerberus Blue',
        inviterName: 'Olga Owner',
        team: [
          { id: 'owner', name: 'Olga Owner', image: null, title: 'CEO' },
          { id: 'a1', name: 'Al', image: null, title: null },
        ],
      },
    })
    // The welcome is marked done by the member first-run itself (Continue or Skip), never on arrival.
    expect(completeWelcomeMock).not.toHaveBeenCalled()
    expect(orgChartRunMock).toHaveBeenCalledWith(expect.objectContaining({ id: 'm1' }), 'org.chart', {})
    expect(inviterIdMock).toHaveBeenCalledWith('bea@x.test')
    expect(onboardingFactsMock).not.toHaveBeenCalled()
    // Later visits: the dashboard, never the setup wizard or the first-run again.
    getDbMock.mockReturnValue(selectChain({ welcomeCompletedAt: new Date() }))
    expect(await load(withFetch({ parent: async () => ({}), locals: { user: { id: 'm1', name: 'Anna' } }, url: new URL('https://os.test/') } as never))).toMatchObject({
      needsOnboarding: false,
      showWelcome: false,
      memberFirstRun: null,
    })
  })

  it('the member first-run drops the inviter line when the invite has no inviter (open join, or they left)', async () => {
    roleMock.mockResolvedValue('member')
    inviterIdMock.mockResolvedValue(null)
    const result = await load(withFetch({ parent: async () => ({}), locals: { user: { id: 'm1', email: 'bea@x.test', name: 'Bea New' } }, url: new URL('https://os.test/') } as never))
    expect(result).toMatchObject({ memberFirstRun: { inviterName: null } })
  })

  it('the owner’s first run stays the company onboarding — no member first-run', async () => {
    isCompanyProviderReadyMock.mockResolvedValue(true)
    const result = await load(withFetch({ parent: async () => ({}), locals: { user: { id: 'u1', name: 'Olga' } }, url: new URL('https://os.test/') } as never))
    expect(result).toMatchObject({ showWelcome: true, memberFirstRun: null })
    expect(orgChartRunMock).not.toHaveBeenCalled()
  })

  it('an account that signed up without an invite founds the company: it keeps the onboarding', async () => {
    roleMock.mockResolvedValue('member')
    invitedMock.mockResolvedValue(false)
    isCompanyProviderReadyMock.mockResolvedValue(false)
    expect(await load(withFetch({ parent: async () => ({}), locals: { user: { id: 'f1', email: 'f@x.test', name: '' } }, url: new URL('https://os.test/') } as never))).toMatchObject({
      needsOnboarding: true,
      showWelcome: true,
    })
    invitedMock.mockResolvedValue(true)
  })

  it('an admin gets the company onboarding only while no provider works', async () => {
    roleMock.mockResolvedValue('admin')
    isCompanyProviderReadyMock.mockResolvedValue(false)
    expect(await load(withFetch({ parent: async () => ({}), locals: { user: { id: 'a1', name: 'Al' } }, url: new URL('https://os.test/') } as never))).toMatchObject({
      needsOnboarding: true,
      showWelcome: true,
    })
    // Once a provider works, an invited admin is welcomed like any member who joined.
    isCompanyProviderReadyMock.mockResolvedValue(true)
    expect(await load(withFetch({ parent: async () => ({}), locals: { user: { id: 'a1', name: 'Al' } }, url: new URL('https://os.test/') } as never))).toMatchObject({
      needsOnboarding: false,
      showWelcome: true,
      memberFirstRun: { inviterName: 'Olga Owner' },
    })
  })

  it('heals an account name that was only saved as the onboarding name', async () => {
    isCompanyProviderReadyMock.mockResolvedValue(true)
    getDbMock.mockReturnValue(selectChain({ welcomeCompletedAt: new Date(), displayName: 'Olivia Owner' }))
    await load(withFetch({ parent: async () => ({}), locals: { user: { id: 'o1', name: '' } }, url: new URL('https://os.test/') } as never))
    expect(setAccountNameMock).toHaveBeenCalledWith('o1', 'Olivia Owner')
    setAccountNameMock.mockClear()
    await load(withFetch({ parent: async () => ({}), locals: { user: { id: 'o1', name: 'Olivia' } }, url: new URL('https://os.test/') } as never))
    expect(setAccountNameMock).not.toHaveBeenCalled()
  })

  it('offers the agent hand-off only while the website is still to do', async () => {
    isCompanyProviderReadyMock.mockResolvedValue(true)
    const event = { parent: async () => ({}), locals: { user: { id: 'u1' } }, url: new URL('https://os.test/') } as never
    expect(await load(withFetch(event))).toMatchObject({ handoffAvailable: true })
    onboardingFactsMock.mockResolvedValue({ website: 'in_progress' })
    expect(await load(withFetch(event))).toMatchObject({ handoffAvailable: false })
  })

  it('flags the return from the provider sign-in so the tour does not replay', async () => {
    isCompanyProviderReadyMock.mockResolvedValue(true)
    const back = {
      locals: { user: { id: 'u1' } },
      url: new URL('https://os.test/?provider=connected'),
    }
    expect(await load(withFetch(back as never))).toMatchObject({ returnedFromProvider: true })
    const plain = { parent: async () => ({}), locals: { user: { id: 'u1' } }, url: new URL('https://os.test/') }
    expect(await load(withFetch(plain as never))).toMatchObject({ returnedFromProvider: false })
  })

  it('redirects unauthenticated users to login', async () => {
    await expect(load(withFetch({ parent: async () => ({}), locals: { user: null } } as never))).rejects.toMatchObject({
      status: 302,
      location: '/login',
    })
  })

  it('gates the dashboard behind first-run onboarding when no provider works', async () => {
    isCompanyProviderReadyMock.mockResolvedValue(false)

    const result = await load(withFetch({
      locals: { user: { id: 'u1' } },
      url: new URL('https://os.test/'),
    } as never))

    expect(result).toMatchObject({
      needsOnboarding: true,
      showWelcome: true,
      byokUiEnabled: true,
      displayName: null,
      needsMail: false,
    })
  })

  it('offers the welcome wizard when a provider works but the tour is not done', async () => {
    isCompanyProviderReadyMock.mockResolvedValue(true)

    const result = await load(withFetch({
      locals: { user: { id: 'u1' } },
      url: new URL('https://os.test/'),
    } as never))

    expect(result).toMatchObject({
      needsOnboarding: false,
      showWelcome: true,
      byokUiEnabled: true,
      displayName: null,
      needsMail: false,
    })
  })

  it('goes straight to the dashboard when the tour is done and a provider works', async () => {
    isCompanyProviderReadyMock.mockResolvedValue(true)
    getDbMock.mockReturnValue(selectChain({ welcomeCompletedAt: new Date('2026-09-22T10:00:00Z') }))

    const result = await load(withFetch({
      locals: { user: { id: 'u1' } },
      url: new URL('https://os.test/'),
    } as never))

    expect(result).toMatchObject({
      needsOnboarding: false,
      showWelcome: false,
      byokUiEnabled: true,
      displayName: null,
      needsMail: false,
    })
  })

  it('opens the dashboard with a provider notice when the tour is done but the provider vanished', async () => {
    isCompanyProviderReadyMock.mockResolvedValue(false)
    getDbMock.mockReturnValue(selectChain({ welcomeCompletedAt: new Date('2026-09-22T10:00:00Z') }))

    const result = await load(withFetch({
      locals: { user: { id: 'u1' } },
      url: new URL('https://os.test/'),
    } as never))

    expect(loadDashboardMock).toHaveBeenCalledWith('u1')
    expect(result).toMatchObject({
      needsOnboarding: false,
      providerMissing: true,
      dashboard: expect.anything(),
      showWelcome: false,
      byokUiEnabled: true,
      displayName: null,
      needsMail: false,
    })
  })

  it('hands the saved name to the wizard so the boot greets by it', async () => {
    isCompanyProviderReadyMock.mockResolvedValue(true)
    getDbMock.mockReturnValue(selectChain({ welcomeCompletedAt: null, displayName: 'Ada' }))

    const result = await load(withFetch({
      locals: { user: { id: 'u1' } },
      url: new URL('https://os.test/'),
    } as never))

    expect(result).toMatchObject({
      needsOnboarding: false,
      showWelcome: true,
      byokUiEnabled: true,
      displayName: 'Ada',
      needsMail: false,
    })
  })

  it('only the owner’s first run carries the AI credit to offer; afterwards it is not even asked for', async () => {
    const credit = { leftEur: 0, paidEur: 0, stepEuros: 5, minEuros: 5, maxEuros: 500 }
    loadAiCreditMock.mockClear().mockResolvedValue(credit)
    isCompanyProviderReadyMock.mockResolvedValue(true)
    const open = () => load(withFetch({ locals: { user: { id: 'u1' } }, url: new URL('https://os.test/') } as never))
    getDbMock.mockReturnValue(selectChain({ welcomeCompletedAt: null, displayName: 'Ada' }))
    roleMock.mockResolvedValue('owner')
    expect(await open()).toMatchObject({ showWelcome: true, aiCredit: credit })
    loadAiCreditMock.mockClear()
    getDbMock.mockReturnValue(selectChain({ welcomeCompletedAt: new Date(), displayName: 'Ada' }))
    expect(await open()).toMatchObject({ showWelcome: false, aiCredit: null })
    expect(loadAiCreditMock).not.toHaveBeenCalled()
    loadAiCreditMock.mockResolvedValue(null)
  })

  it('a company already on its own key is offered no AI credit: it spends none', async () => {
    loadAiCreditMock.mockClear().mockResolvedValue({ leftEur: 0, paidEur: 0, stepEuros: 5, minEuros: 5, maxEuros: 500 })
    slotSourceMock.mockResolvedValueOnce('byok')
    isCompanyProviderReadyMock.mockResolvedValue(true)
    getDbMock.mockReturnValue(selectChain({ welcomeCompletedAt: null, displayName: 'Ada' }))
    roleMock.mockResolvedValue('owner')
    const result = await load(withFetch({ locals: { user: { id: 'u1' } }, url: new URL('https://os.test/') } as never))
    expect(result).toMatchObject({ showWelcome: true, aiCredit: null })
    expect(loadAiCreditMock).not.toHaveBeenCalled()
    loadAiCreditMock.mockResolvedValue(null)
  })

  it('never gates harness accounts — no wizard, no tour', async () => {
    authDbMock.select = () => selectChain({ accountKind: 'harness', onboardingCompleted: true })
    isCompanyProviderReadyMock.mockResolvedValue(false)

    const result = await load(withFetch({
      locals: { user: { id: 'u1' } },
      url: new URL('https://os.test/'),
    } as never))

    expect(result).toMatchObject({
      needsOnboarding: false,
      showWelcome: false,
      byokUiEnabled: true,
      displayName: null,
      needsMail: false,
    })
  })

  it('the dashboard loads only once the first-run flows are done', async () => {
    isCompanyProviderReadyMock.mockResolvedValue(false)
    const first = await load(withFetch({ parent: async () => ({}), locals: { user: { id: 'u1' } }, url: new URL('https://os.test/') } as never))
    expect(first).toMatchObject({ showWelcome: true, dashboardShown: false, dashboard: null })
    expect(loadDashboardMock).not.toHaveBeenCalled()
    expect(orgChartRunMock).not.toHaveBeenCalledWith(expect.anything(), 'dashboard.inbox', {})

    isCompanyProviderReadyMock.mockResolvedValue(true)
    getDbMock.mockReturnValue(selectChain({ welcomeCompletedAt: new Date() }))
    const done = await load(withFetch({ parent: async () => ({}), locals: { user: { id: 'u1' } }, url: new URL('https://os.test/') } as never))
    expect(loadDashboardMock).toHaveBeenCalledWith('u1')
    expect(done).toMatchObject({
      showWelcome: false,
      needsOnboarding: false,
      dashboard: {
        overview: { modules: [], actions: [], approvals: [] },
        backup: null,
        update: null,
        signalsNotice: { embed: 'traces.signals-notice' },
        // Wish 57d4249f: the inbox sections and this person's section choice, through the registry as them.
        inbox: INBOX,
        sections: { hidden: ['drive'], order: [] },
      },
    })
    expect(orgChartRunMock).toHaveBeenCalledWith({ id: 'u1' }, 'dashboard.inbox', {})
    expect(orgChartRunMock).toHaveBeenCalledWith({ id: 'u1' }, 'dashboard.sections', {})
    expect(loadEmbedMock).toHaveBeenCalledWith(expect.objectContaining({ url: new URL('https://os.test/') }), 'traces.signals-notice')
    // Got it is the embed's own action now (/_embed/traces/signals-notice ?/signalsNoticeSeen).
    expect('signalsNoticeSeen' in actions).toBe(false)
  })

  it('a navigation inside the app leaves the dashboard data to the browser cache (no dashboard reads)', async () => {
    isCompanyProviderReadyMock.mockResolvedValue(true)
    getDbMock.mockReturnValue(selectChain({ welcomeCompletedAt: new Date() }))
    const nav = await load(
      withFetch({ parent: async () => ({}), locals: { user: { id: 'u1' } }, url: new URL('https://os.test/'), isDataRequest: true } as never),
    )
    expect(nav).toMatchObject({ showWelcome: false, dashboardShown: true, dashboard: null })
    expect(loadDashboardMock).not.toHaveBeenCalled()
    expect(loadEmbedMock).not.toHaveBeenCalled()
    expect(orgChartRunMock).not.toHaveBeenCalledWith(expect.anything(), 'dashboard.inbox', {})
  })

  it('greets by the first name of the account, else of the onboarding name', async () => {
    isCompanyProviderReadyMock.mockResolvedValue(true)
    getDbMock.mockReturnValue(selectChain({ welcomeCompletedAt: new Date() }))
    const profile = await load(withFetch({ parent: async () => ({}), locals: { user: { id: 'u1', name: 'Ada Lovelace', firstName: 'Augusta' } }, url: new URL('https://os.test/') } as never))
    expect(profile).toMatchObject({ greetingName: 'Augusta' })
    getDbMock.mockReturnValue(selectChain({ welcomeCompletedAt: new Date(), displayName: 'Ada Lovelace' }))
    const named = await load(withFetch({ parent: async () => ({}), locals: { user: { id: 'u1', name: 'Grace Hopper' } }, url: new URL('https://os.test/') } as never))
    expect(named).toMatchObject({ greetingName: 'Grace' })
    const onboardingOnly = await load(withFetch({ parent: async () => ({}), locals: { user: { id: 'u1', name: '' } }, url: new URL('https://os.test/') } as never))
    expect(onboardingOnly).toMatchObject({ greetingName: 'Ada' })
    getDbMock.mockReturnValue(selectChain({ welcomeCompletedAt: new Date() }))
    const anonymous = await load(withFetch({ parent: async () => ({}), locals: { user: { id: 'u1', name: ' ' } }, url: new URL('https://os.test/') } as never))
    expect(anonymous).toMatchObject({ greetingName: null })
  })

  it('carries no chat transcript: the conversation lives in the assistant panel', async () => {
    isCompanyProviderReadyMock.mockResolvedValue(true)
    getDbMock.mockReturnValue(selectChain({ welcomeCompletedAt: new Date() }))
    const data = await load(withFetch({ parent: async () => ({}), locals: { user: { id: 'u1' } }, url: new URL('https://os.test/') } as never))
    expect(data).not.toHaveProperty('chatHistory')
    expect(data).not.toHaveProperty('chatSessionId')
  })
})

describe('nucleus page actions', () => {
  const QUESTION = '3e9b6f4b-bc88-4f5d-a03b-9d4e5f607182'
  const post = (fields: Record<string, string>) => {
    const form = new FormData()
    for (const [k, v] of Object.entries(fields)) form.set(k, v)
    return { parent: async () => ({}), locals: { user: { id: 'u1' } }, request: new Request('https://os.test/?/decisionAnswer', { method: 'POST', body: form }) } as never
  }

  it('decisionAnswer: a Needs you answer is decisions.answer as the signed-in person (CB2)', async () => {
    const run = vi.fn(async () => ({ decisionId: QUESTION, kind: 'demo.k', choice: 'yes' }))
    _dashboardDeps.run = run as never
    await expect(actions.decisionAnswer(post({ decision_id: QUESTION, choice: 'yes' }))).resolves.toEqual({
      action: 'decisionAnswer',
      ok: true,
      decisionId: QUESTION,
    })
    expect(run).toHaveBeenCalledWith({ id: 'u1' }, 'decisions.answer', { decision_id: QUESTION, choice: 'yes' })
  })

  it('setSections: hiding or reordering a section is dashboard.set_sections as the signed-in person (wish 57d4249f)', async () => {
    const run = vi.fn(async () => ({ hidden: ['drive'], order: ['email'] }))
    _dashboardDeps.run = run as never
    await expect(actions.setSections(post({ sections: JSON.stringify({ hidden: ['drive'], order: ['email'] }) }))).resolves.toEqual({
      action: 'setSections',
      ok: true,
    })
    expect(run).toHaveBeenCalledWith({ id: 'u1' }, 'dashboard.set_sections', { hidden: ['drive'], order: ['email'] })
  })

  it('setSections: a refusal comes back as the tool’s sentence (400)', async () => {
    _dashboardDeps.run = (async () => {
      throw new KernelError('invalid_input', 'order names "email" twice')
    }) as never
    const out = (await actions.setSections(post({ sections: '{"hidden":[],"order":["email","email"]}' }))) as unknown as { status: number; data: { error: string } }
    expect(out.status).toBe(400)
    expect(out.data.error).toBe('order names "email" twice')
  })

  it('decisionAnswer: a refusal comes back as the tool’s sentence (400)', async () => {
    _dashboardDeps.run = (async () => {
      throw new KernelError('invalid_input', 'This question was already answered.')
    }) as never
    const out = (await actions.decisionAnswer(post({ decision_id: QUESTION, choice: 'yes' }))) as unknown as { status: number; data: { error: string } }
    expect(out.status).toBe(400)
    expect(out.data.error).toBe('This question was already answered.')
  })
})
