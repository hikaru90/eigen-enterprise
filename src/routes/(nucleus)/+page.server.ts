import type { Actions, PageServerLoad } from './$types'
import { fail, redirect } from '@sveltejs/kit'
import { KernelError } from '$lib/kernel/errors'
import { eq } from 'drizzle-orm'
import { splitDisplayName } from '$lib/server/auth-user-name'
import { getUserRole, isAdminRole } from '$lib/server/auth/user-role'
import { getDb } from '$lib/server/db'
import { authDb } from '$lib/server/db/auth-db'
import { user } from '$lib/server/db/auth.schema'
import { userPreference } from '$lib/server/db/schema'
import { domainsFromEnv } from '$lib/server/domains/env'
import { errorReport } from '$lib/server/errors/report'
import { registrantDefaults } from '$lib/server/domains/registrant-defaults'
import { readHostedAddress } from '$lib/server/ee/hosted-address'
import { isCompanyProviderReady } from '$lib/server/llm/provider-ready'
import { companyMail } from '$lib/server/mail'
import { managedMailFromEnv } from '$lib/server/mail/managed-env'
import { companyOnboardingFor, joinedTheCompany } from '$lib/server/members/joined'
import { onboardingFactsFor } from '$lib/server/onboarding/assisted'
import {
  firstRunTeam,
  inviterIdFor,
  inviterNameIn,
  memberFirstRunFor,
  type MemberFirstRun,
  type OrgChartPerson,
} from '$lib/server/onboarding/member-first-run'
import { personRun, type PersonRunner } from '$lib/server/org/person-run'
import { livePrivacy, type PrivacyReader } from '$lib/server/privacy'
import { presentOrgChart } from '$lib/server/privacy/org'
import { setAccountName } from '$lib/server/onboarding/welcome'
import { companySlotSource } from '$lib/server/llm/slots'
import { loadAiCredit } from '$lib/server/settings/ai-monthly-limit-page'
import { dashboardFor } from '$lib/server/overview/dashboard-for'
import { foundingCompanyName } from '$lib/server/overview/sources'
import { isByokUiEnabled } from '$lib/server/settings/byok-ui'

export const load: PageServerLoad = async (event) => {
  // Layout loads finish inside the request before this load may redirect (round 6 X3b).
  await event.parent()
  if (!event.locals.user) {
    throw redirect(302, '/login')
  }

  const userId = event.locals.user.id
  const [authUser] = await authDb
    .select({ accountKind: user.accountKind })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1)

  const isHarness = authUser?.accountKind === 'harness'
  const providerReady = await isCompanyProviderReady()
  const role = await getUserRole(userId)
  const isAdmin = isAdminRole(role)
  // The company onboarding is the owner's (see companyOnboardingFor): an
  // invited (or open-join) member already gave their name and goes straight in.
  const companyOnboarding = companyOnboardingFor({
    role,
    invited: role !== 'owner' && (await joinedTheCompany({ id: userId, email: event.locals.user.email ?? '' })),
    providerReady,
  })

  // Welcome tour gate: shown until the user finishes (or skips) it once. Harness
  // accounts exist for automated verification — they never see product surfaces.
  // The owner's tour is the company onboarding (welcome-wizard); a person who
  // joined gets the member first-run instead (plan/member-first-run.md).
  let ownerWelcome = false
  let memberWelcome = false
  let displayName: string | null = null
  if (!isHarness) {
    const [pref] = await getDb()
      .select({
        welcomeCompletedAt: userPreference.welcomeCompletedAt,
        displayName: userPreference.displayName,
      })
      .from(userPreference)
      .where(eq(userPreference.userId, userId))
      .limit(1)
    ownerWelcome = companyOnboarding && pref?.welcomeCompletedAt == null
    memberWelcome = memberFirstRunFor({
      harness: isHarness,
      companyOnboarding,
      welcomeCompleted: pref?.welcomeCompletedAt != null,
    })
    displayName = pref?.displayName ?? null
    // A name given before it was saved to the account (older installs): heal it.
    if (displayName && !event.locals.user.name?.trim()) await setAccountName(userId, displayName)
  }
  // Either first run is full-screen: the shell stays hidden until it is done (shellVisible).
  const showWelcome = ownerWelcome || memberWelcome

  // First-run gate: without a working provider there is no product — the page IS the
  // setup wizard. Harness accounts bypass (they exist for automated verification).
  // The full-screen gate holds only inside the first-run tour (the wizard's provider
  // step). Once the tour is done, `/` is always the company dashboard; a missing
  // provider becomes a notice there that links to the connect step.
  const providerMissing = !isHarness && companyOnboarding && !providerReady
  const needsOnboarding = providerMissing && ownerWelcome

  // The owner sets up company email in the onboarding (sign-in codes depend on it): a domain, then the
  // sender address. With eigenEnterprise Mail that is still to do until a default sender exists, but there
  // are no keys (plan/managed-domains.md, "The two onboarding steps").
  const needsMail = !isHarness && isAdmin && !(await companyMail().isConfigured())
  const managedMail = managedMailFromEnv() !== null
  const canBuyDomain = domainsFromEnv() !== null

  return {
    needsOnboarding,
    providerMissing,
    showWelcome,
    // The dashboard (polish P-2) once the full-screen first-run tour is done.
    dashboardShown: !showWelcome,
    // Its data (lib/server/overview/dashboard-for.ts): inline on a full page load only. A navigation
    // inside the app (a data request) leaves it out — the browser's dashboard cache shows what it has
    // at once and reads GET /api/dashboard in the background (dashboard-cache.svelte.ts, +page.ts).
    dashboard: showWelcome || event.isDataRequest ? null : await dashboardFor(event, event.locals.user, _dashboardDeps.run),
    greetingName: greetingName(event.locals.user, displayName),
    // Back from the provider's sign-in redirect (OpenRouter callback): don't replay the tour.
    returnedFromProvider: event.url.searchParams.get('provider') === 'connected',
    // The agent's onboarding hand-off only applies while the website is still to do.
    handoffAvailable: ownerWelcome && (await onboardingFactsFor(userId))?.website === 'not_started',
    // The member first-run's acts (member-welcome.svelte): the name, the company, who invited them, the team.
    memberFirstRun: memberWelcome
      ? await memberFirstRunData(event.locals.user, greetingName(event.locals.user, displayName))
      : null,
    // Prepaid AI on a hosted plan: the owner's tour offers credit (asked from the hosting only then).
    // A company already on its own key spends no credit: nothing to offer.
    aiCredit:
      ownerWelcome && role === 'owner' && (await companySlotSource(null)) === 'eigeninference'
        ? await loadAiCredit(userId)
        : null,
    byokUiEnabled: isByokUiEnabled(),
    displayName,
    needsMail,
    // The Domain act: buying is offered on managed boxes (EE_DOMAINS_*); the Email act needs no keys with eigenEnterprise Mail.
    // A company hosted by eigenEnterprise also gets its free address there, in place of Skip (plan/hosted-address.md).
    domainSetup: needsMail
      ? {
          managedMail,
          canBuy: canBuyDomain,
          registrant: canBuyDomain && ownerWelcome ? await registrantDefaults(event.locals.user) : null,
          hostedAddress: await readHostedAddress(),
        }
      : null,
  }
}

/** Overridable in tests. */
export const _dashboardDeps: { run: PersonRunner; privacy: PrivacyReader } = { run: personRun, privacy: livePrivacy }

export const actions: Actions = {
  /**
   * A person answers a decision question in Needs you (CB2): decisions.answer as them, through
   * the kernel registry (the same tool the CLI and the brain use).
   */
  decisionAnswer: async ({ locals, request }) => {
    const user = locals.user
    if (!user) throw redirect(302, '/login')
    const form = await request.formData()
    const input = { decision_id: form.get('decision_id')?.toString() ?? '', choice: form.get('choice')?.toString() ?? '' }
    try {
      await _dashboardDeps.run(user, 'decisions.answer', input)
      return { action: 'decisionAnswer' as const, ok: true as const, decisionId: input.decision_id }
    } catch (err) {
      const refused = err instanceof KernelError
      if (!refused) console.error('[dashboard] decisions.answer failed', err)
      return fail(refused ? 400 : 500, {
        action: 'decisionAnswer' as const,
        decisionId: input.decision_id,
        ...errorReport(err, {
          attempted: 'Answering a decision question (Needs you)',
          tool: 'decisions.answer',
          input,
          plain: (e) => (e instanceof KernelError ? e.message : 'Your answer could not be saved. Try again.'),
          nextSteps: ['decisions.answer (src/lib/kernel/decision-tools.ts → src/lib/server/decisions/service.ts answerQuestion) refused or failed.'],
        }),
      })
    }
  },
  /** Hide/show or reorder a dashboard section (wish 57d4249f): dashboard.set_sections as the person. */
  setSections: async ({ locals, request }) => {
    const user = locals.user
    if (!user) throw redirect(302, '/login')
    const raw = (await request.formData()).get('sections')?.toString() ?? ''
    let input: unknown
    try {
      input = JSON.parse(raw)
    } catch {
      return fail(400, { action: 'setSections' as const, error: 'sections must be JSON { hidden, order }' })
    }
    try {
      await _dashboardDeps.run(user, 'dashboard.set_sections', input)
      return { action: 'setSections' as const, ok: true as const }
    } catch (err) {
      const refused = err instanceof KernelError
      if (!refused) console.error('[dashboard] dashboard.set_sections failed', err)
      return fail(refused ? 400 : 500, {
        action: 'setSections' as const,
        ...errorReport(err, {
          attempted: 'Changing the sections on your dashboard',
          tool: 'dashboard.set_sections',
          input,
          plain: (e) => (e instanceof KernelError ? e.message : 'Your dashboard sections could not be saved. Try again.'),
          nextSteps: ['dashboard.set_sections (src/lib/kernel/dashboard-tools.ts → src/lib/server/dashboard/port.ts saveSectionPrefs) refused or failed.'],
        }),
      })
    }
  },
  /** The Recap section's Make it now (wish b62eee0d): recap.run_now as the person, through the registry. */
  recapRunNow: async ({ locals }) => {
    const user = locals.user
    if (!user) throw redirect(302, '/login')
    try {
      const outcome = await _dashboardDeps.run<{ status: string }>(user, 'recap.run_now', {})
      return { action: 'recapRunNow' as const, ok: true as const, status: outcome.status }
    } catch (err) {
      const refused = err instanceof KernelError
      if (!refused) console.error('[dashboard] recap.run_now failed', err)
      return fail(refused ? 400 : 500, {
        action: 'recapRunNow' as const,
        ...errorReport(err, {
          attempted: 'Making your daily recap now (dashboard)',
          tool: 'recap.run_now',
          input: {},
          plain: (e) => (e instanceof KernelError ? e.message : 'Your recap could not be made. Try again.'),
          nextSteps: ['recap.run_now (the recap module, hikaru90/ee-mod-recap: tools.ts → run.ts runRecapFor) refused or failed.'],
        }),
      })
    }
  },
  /** Tick off a Needs-you item for this person (wish 10323d4d): dashboard.inbox_done as them; decides nothing. */
  inboxDone: async ({ locals, request }) => doneAction(locals.user, request, 'dashboard.inbox_done'),
  /** Take a tick back (the dashboard's Undo): dashboard.inbox_undone as the person. */
  inboxUndone: async ({ locals, request }) => doneAction(locals.user, request, 'dashboard.inbox_undone'),
  /** What's happening's Refresh (wish 75a4e570): dashboard.patterns_refresh as the person, through the registry. */
  patternsRefresh: async ({ locals }) => {
    const user = locals.user
    if (!user) throw redirect(302, '/login')
    try {
      await _dashboardDeps.run(user, 'dashboard.patterns_refresh', {})
      return { action: 'patternsRefresh' as const, ok: true as const }
    } catch (err) {
      const refused = err instanceof KernelError
      if (!refused) console.error('[dashboard] dashboard.patterns_refresh failed', err)
      return fail(refused ? 400 : 500, {
        action: 'patternsRefresh' as const,
        ...errorReport(err, {
          attempted: "Refreshing What's happening on the dashboard",
          tool: 'dashboard.patterns_refresh',
          input: {},
          plain: (e) => (e instanceof KernelError ? e.message : "What's happening could not be refreshed. Try again."),
          nextSteps: ['dashboard.patterns_refresh (src/lib/kernel/pattern-tools.ts → src/lib/server/patterns/service.ts refreshPatternDigest) refused or failed.'],
        }),
      })
    }
  },
}

async function doneAction(
  user: App.Locals['user'],
  request: Request,
  tool: 'dashboard.inbox_done' | 'dashboard.inbox_undone',
) {
  if (!user) throw redirect(302, '/login')
  const form = await request.formData()
  const input = { kind: form.get('kind')?.toString() ?? '', id: form.get('id')?.toString() ?? '' }
  const action = tool === 'dashboard.inbox_done' ? ('inboxDone' as const) : ('inboxUndone' as const)
  try {
    await _dashboardDeps.run(user, tool, input)
    return { action, ok: true as const, kind: input.kind, id: input.id }
  } catch (err) {
    const refused = err instanceof KernelError
    if (!refused) console.error(`[dashboard] ${tool} failed`, err)
    return fail(refused ? 400 : 500, {
      action,
      ...errorReport(err, {
        attempted: tool === 'dashboard.inbox_done' ? 'Ticking off an item in Needs you' : 'Taking back a ticked-off item in Needs you',
        tool,
        input,
        plain: (e) => (e instanceof KernelError ? e.message : 'That could not be saved. Try again.'),
        nextSteps: [`${tool} (src/lib/kernel/dashboard-tools.ts → src/lib/server/dashboard/port.ts) refused or failed.`],
      }),
    })
  }
}

/**
 * The member first-run's facts: the team from org.chart (the registry read,
 * as the member — every member may read it; hidden people left out in privacy mode), the inviter from their accepted
 * invite (null for open join or when the inviter left), the company's name.
 */
async function memberFirstRunData(
  account: { id: string; email?: string | null },
  firstName: string | null,
): Promise<MemberFirstRun> {
  const [chart, inviterId, companyName, privacy] = await Promise.all([
    _dashboardDeps.run<{ people: OrgChartPerson[] }>(account, 'org.chart', {}),
    inviterIdFor(account.email ?? ''),
    foundingCompanyName(),
    _dashboardDeps.privacy(account.id),
  ])
  // Privacy mode: a hidden person is not in the team, and a hidden inviter is not named.
  const people = presentOrgChart(privacy, chart.people)
  return {
    firstName,
    companyName,
    inviterName: inviterNameIn(people, inviterId),
    team: firstRunTeam(people, account.id),
  }
}

/** The dashboard greets by first name: the account's, else split from its name or the onboarding name. */
function greetingName(
  account: { firstName?: string | null; name?: string | null },
  displayName: string | null,
): string | null {
  return (
    account.firstName?.trim() ||
    splitDisplayName(account.name ?? '').firstName ||
    splitDisplayName(displayName ?? '').firstName ||
    null
  )
}
