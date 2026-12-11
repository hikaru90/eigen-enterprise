import type postgres from 'postgres'
import type * as Sdk from '../../../contracts/sdk/official'
import { bindOfficialHost } from '../../../contracts/sdk/official/host'
import { bindPageHost } from '../../../contracts/sdk/official/pages'
import { bindPageActions } from '../../../contracts/sdk/official/pages'
import { moduleSource } from '$lib/kernel/cloudevents'
import { KernelError, type KernelErrorCode } from '$lib/kernel/errors'
import type { CoreEventType } from '$lib/kernel/event-catalog'
import { formerMemberLabel } from '$lib/members/former-member'
import { emitKernelEvent } from '$lib/kernel/events'
import type { ModuleManifest } from '$lib/kernel/modules'
import type { ToolContext, ToolDescriptor, ToolPrincipal } from '$lib/kernel/types'
import type { Locale } from '$lib/paraglide/runtime'
import { isAdminRole, kernelRolesFor } from '$lib/server/auth/roles'
import type * as GuestAccess from '$lib/server/demo/guest-access'
import { errorReport } from '$lib/server/errors/report'
import { refusalReport } from '$lib/server/errors/report'
import { DomainsApiError, domainsClient } from '$lib/server/domains/client'
import { HostTargetError, httpsOnlyOf, removeTarget, setHttpsOnly, setTarget, showsOf } from '$lib/server/domains/targets'
import { EeClient, SubstrateError, SubstrateUnavailableError, type EeStatus } from '$lib/server/ee/client'
import { requireHuman } from '$lib/server/ee/human'
import { assertOutputScript } from '$lib/server/llm/output-language'
// contribute on the SDK (ctx.install, officialInstallServices below):
import { APP_VERSION } from '$lib/app-version'
import { decryptEnvelope, encryptEnvelope } from '$lib/server/crypto/envelope'
import { env as privateEnv } from '$lib/server/env/private-env'
import type { OfficialToolContext } from './context'
import { officialHubServices } from './hub-services'
// calendar on the SDK (ctx.jobs, ctx.oauthKept, below):
import { provideModuleJobHandler } from '$lib/server/job-queue/module-jobs'
import { hostOAuth as hostOAuthLive } from '$lib/server/oauth/live'

/**
 * The core side of the official-module SDK (contracts/sdk/official, plan/phase-module-repos.md R3):
 * the host binding (tool errors are the kernel's KernelError) and the per-module services of the
 * context (events stamped with the module's source, data, people, llm, push). Every server service
 * is imported when first called, so loading a module touches no database, and a process without
 * one (the CLI from source, specs) fails at the call, loudly.
 */

/** Installs the SDK host: `toolError` in any official module throws the kernel's own KernelError. */
export function bindCoreOfficialHost(): void {
  bindOfficialHost({
    toolError: (code, message, details) => new KernelError(code as KernelErrorCode, message, details),
  })
}

/** The SDK part of one module's context. `db` is the module's own connection (throws where there is none). */
export type OfficialSdkServices = Pick<Sdk.OfficialModuleContext, 'moduleId' | 'events' | 'data' | 'people' | 'llm' | 'push'> & {
  /** The makers' hub modules' services (contracts/sdk/official/hub.ts, read with hubServices(ctx)). */
  hub: Sdk.HubServices & { moduleHub: Sdk.ModuleHubServices }
  /** This install and its company (contracts/sdk/official/install.ts, read with installOf(ctx)). */
  install: Sdk.InstallServices
}

export function officialSdkServices(
  moduleId: string,
  kernel: Pick<OfficialToolContext, 'eventSink'>,
  db: () => postgres.Sql,
): OfficialSdkServices {
  return {
    moduleId,
    events: {
      emit: async (type, payload) => {
        // emitKernelEvent refuses a type outside the core event catalog.
        await emitKernelEvent(kernel.eventSink, { type: type as CoreEventType, source: moduleSource(moduleId), payload })
      },
    },
    data: {
      db,
      // The app's pooled handle (the background pool outside a request, the request's inside one).
      companyTables: async () => (await import('$lib/server/db')).appSql,
    },
    people: {
      members: async () => {
        const [{ authDb }, { user }, { eq }, { dbMemberStore }, { kernelRolesFor }] = await Promise.all([
          import('$lib/server/db/auth-db'),
          import('$lib/server/db/auth.schema'),
          import('drizzle-orm'),
          import('$lib/server/members/db-store'),
          import('$lib/server/auth/roles'),
        ])
        const humans = new Set(
          (await authDb.select({ id: user.id }).from(user).where(eq(user.kind, 'human'))).map((r) => r.id),
        )
        return (await dbMemberStore.listMembers())
          .filter((x) => humans.has(x.id))
          .map((x) => ({ id: x.id, name: x.name, roles: kernelRolesFor(x.role) }))
      },
      timeZone: async (personId) => {
        const [{ authDb }, { userPreference }, { eq }] = await Promise.all([
          import('$lib/server/db/auth-db'),
          import('$lib/server/db/brain.schema'),
          import('drizzle-orm'),
        ])
        const [row] = await authDb
          .select({ timeZone: userPreference.preferredTimezone })
          .from(userPreference)
          .where(eq(userPreference.userId, personId))
          .limit(1)
        return row?.timeZone ?? null
      },
      uiLocale: async (personId) => (await import('$lib/server/members/language-db')).memberUiLocale(personId),
      asPerson: async (personId, fn) => (await import('$lib/server/db')).withDbUser(personId, () => fn()),
    },
    llm: {
      chat: async (input) =>
        (await import('$lib/server/llm/llm-client')).llmChatCompletion(
          input as Parameters<typeof import('$lib/server/llm/llm-client').llmChatCompletion>[0],
        ),
      onCompanyProvider: async (fn) => (await import('$lib/server/llm/company-provider')).onCompanyProvider(fn),
      assertOutputScript: (text, opts) => assertOutputScript(text, opts),
    },
    push: {
      toPerson: async (personId, payload) => (await import('$lib/server/push/person')).pushToPerson(personId, payload),
    },
    hub: officialHubServices(moduleId),
    install: officialInstallServices(moduleId, kernel),
  }
}

// ── compile-time conformance: the host accepts exactly what the SDK describes ──────────────────
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
type Assert<T extends true> = T
export type _SdkConformance = [
  Assert<Equal<Sdk.Locale, Locale>>,
  Assert<Sdk.ToolDescriptor extends ToolDescriptor ? true : false>,
  Assert<Sdk.ToolPrincipal extends ToolPrincipal ? true : false>,
  Assert<ToolContext extends Sdk.ToolContext ? true : false>,
  Assert<Sdk.OfficialModuleManifest extends ModuleManifest ? true : false>,
  Assert<Sdk.ToolErrorCode extends KernelErrorCode ? true : false>,
]

// ── wave 3b (appended): auth, oauth/secrets and the page host ─────────────────────────────────

/** The signed-out DB session a request without a person runs in (hooks.server.ts). */
const SIGNED_OUT = ''

/**
 * `ctx.auth` (contracts/sdk/official/auth.ts): accounts, roles, invites and login-free guest access
 * stay core auth; a module asks here. Every service is imported when first called.
 */
export function officialSdkAuth(kernel: Pick<OfficialToolContext, 'eventSink'>): Sdk.ModuleAuth {
  const roleOf = async (userId: string) => (await import('$lib/server/auth/user-role')).getUserRole(userId)
  const personOf = async (userId: string): Promise<Sdk.AuthPerson | null> => {
    const person = await (await import('$lib/server/auth/user-role')).personFor(userId)
    return person ? { id: person.id, roles: person.roles } : null
  }
  const guestDeps = async (): Promise<GuestAccess.DemoGuestDeps> => {
    const db = await import('$lib/server/demo/guest-access-db')
    return {
      store: db.dbDemoGuestStore,
      demoModuleActive: db.isDemoModuleActiveInDb,
      findUserById: db.findDemoGuestUserById,
      findUserByEmail: db.findDemoGuestUserByEmail,
      audit: async (event) => {
        if (!kernel.eventSink) return
        await emitKernelEvent(kernel.eventSink, { ...event, source: 'demo' })
      },
    }
  }
  return {
    roleOf,
    personOf,
    /**
     * A person joins the way people do: `by` invites (inviteMember, the service behind
     * members.invite; no mail: the service's own "mail is not set up" branch), the invite is
     * accepted in a signed-out session and creates the account with the invited role through
     * Better Auth's user-create hook (createInvitedAccount; nobody is signed in).
     */
    addMember: async (by, m) => {
      const [{ withDbUser }, { auth }, { humanActor, inviteMember, memberDeps }, { createInvitedAccount }, { dbMemberStore }] =
        await Promise.all([
          import('$lib/server/db'),
          import('$lib/server/auth'),
          import('$lib/server/members'),
          import('$lib/server/members/accept'),
          import('$lib/server/members/db-store'),
        ])
      const noMail = {
        isConfigured: async () => false,
        send: async () => {
          throw new Error('addMember never mails an invite')
        },
      }
      // Inviting runs in the inviter's own DB session (Settings → Members as them) …
      const invite = await withDbUser(by.id, async () =>
        inviteMember(await humanActor(by.id), { email: m.email, role: m.role }, { ...(await memberDeps()), mail: noMail }),
      )
      const token = new URL(invite.url).searchParams.get('token')
      if (!token) throw new Error(`invite for ${m.email} carries no token`)
      // … accepting in a signed-out one (the /invite page before the person exists).
      const authCtx = await auth.$context
      await withDbUser(SIGNED_OUT, () =>
        createInvitedAccount(
          token,
          { name: m.name },
          {
            store: dbMemberStore,
            // What the email-code sign-in does for a new address, minus the session: the account
            // (emailVerified, as the code would prove), through the same hooks.
            createAccount: (email, name) =>
              authCtx.internalAdapter.createUser({ email, name, emailVerified: true }, { method: 'email-otp' }),
          },
        ),
      )
      const member = await dbMemberStore.findMemberByEmail(m.email)
      if (!member) throw new Error(`${m.email} accepted the invite but is no member`)
      const person = await personOf(member.id)
      if (!person) throw new Error(`user ${member.id} is not a member`)
      return person
    },
    guestAccess: {
      read: async (actorId) => {
        const { readDemoGuestAccess } = await import('$lib/server/demo/guest-access')
        return readDemoGuestAccess({ id: actorId, role: await roleOf(actorId) }, await guestDeps())
      },
      configure: async (actorId, input) => {
        const { configureDemoGuestAccess } = await import('$lib/server/demo/guest-access')
        return configureDemoGuestAccess({ id: actorId, role: await roleOf(actorId) }, input, await guestDeps())
      },
    },
  }
}

/**
 * The SDK page host (contracts/sdk/official/pages.ts): what a module's route files get from the core
 * (the signed-in member, registry calls as them, the error shape). Bound when a module context is
 * made (context.ts), like the SDK host.
 */
export function bindCorePageHost(kernel: Pick<OfficialToolContext, 'registry'>): void {
  bindPageHost({
    member: async (userId) => {
      const role = await (await import('$lib/server/auth/user-role')).getUserRole(userId)
      if (!role) return null
      return { id: userId, role, roles: kernelRolesFor(role), admin: isAdminRole(role) }
    },
    run: (tool, input, call) => kernel.registry.execute(tool, input, call),
    errorReport: (err, ctx) => errorReport(err, ctx),
  })
}

export type _SdkConformanceWave3b = [
  Assert<Equal<Sdk.MemberRole, import('$lib/server/auth/roles').MemberRole>>,
  Assert<Equal<Sdk.GuestAccessView, GuestAccess.DemoGuestAccessView>>,
  Assert<Equal<typeof Sdk.GUEST_ACCESS_DEFAULT_EMAIL, typeof GuestAccess.DEFAULT_DEMO_GUEST_EMAIL>>,
  Assert<Equal<typeof Sdk.GUEST_ACCESS_DEFAULT_AI_CALLS_PER_IP, typeof GuestAccess.DEFAULT_DEMO_AI_CALLS_PER_IP>>,
  Assert<Equal<typeof Sdk.GUEST_ACCESS_MAX_AI_CALLS_PER_IP, typeof GuestAccess.MAX_DEMO_AI_CALLS_PER_IP>>,
  Assert<Sdk.AnyToolErrorCode extends KernelErrorCode ? true : false>,
  Assert<Sdk.OfficialModuleManifestFull extends ModuleManifest ? true : false>,
  Assert<Equal<Sdk.OAuthErrorCode, import('$lib/server/oauth').OAuthError['code']>>,
  Assert<Equal<Sdk.OAuthGrant, import('$lib/server/oauth').OAuthGrant>>,
  Assert<Equal<Sdk.OAuthProviderStatus, import('$lib/server/oauth/service').OAuthProviderStatus>>,
  // The host's client and secrets are what a module is promised (they may offer more).
  Assert<import('$lib/server/oauth').OAuthClient extends Sdk.ModuleOAuthClient ? true : false>,
  Assert<import('./secrets').ModuleSecrets extends Sdk.ModuleSecrets ? true : false>,
  Assert<Pick<import('$lib/server/oauth').HostOAuth, 'client'> extends Sdk.ModuleOAuth ? true : false>,
  Assert<Equal<Sdk.PageAgentReport, import('$lib/errors/agent-report').AgentReport>>,
]

// ── wave 4a (appended): the company's server (ee), the control plane's domains, page actions ─────

/** The ee calls the hosting service makes (the domains tools' former DomainsEe). */
export type HostingEe = Pick<EeClient, 'status' | 'addDomain' | 'removeDomain' | 'retryCertificate' | 'setDomainHttp'>

/**
 * `ctx.hosting` (contracts/sdk/official/hosting.ts): ee's status and the one hostname-target rule
 * (src/lib/server/domains/targets.ts, which the website's tools use too), requireHuman (D11) and the
 * classification of the host's own error classes. `ee` defaults to the box's control socket (made at
 * the first call); a spec gives a fake. None of these touch a database.
 */
export function officialSdkHosting(ee?: HostingEe): Sdk.ModuleHosting {
  let made: HostingEe | null = ee ?? null
  const client = (): HostingEe => (made ??= new EeClient())
  // A status a module reads is the one status() answered (EeStatus): the targets' rules read it as such.
  const asEe = (status: Sdk.HostingStatus) => status as EeStatus
  return {
    status: () => client().status(),
    showsOf: (status, host) => showsOf(asEe(status), host),
    httpsOnlyOf: (status, host) => httpsOnlyOf(asEe(status), host),
    setTarget: (i) => setTarget(client(), i),
    removeTarget: (i) => removeTarget(client(), i),
    setHttpsOnly: (i) => setHttpsOnly(client(), i),
    retryCertificate: (host, author) => client().retryCertificate(host, author),
    requireHuman: (ctx, tool, where) => requireHuman(ctx as ToolContext, tool, where),
    targetError: (message, options) => new HostTargetError(message, options),
    failureOf: (err) => {
      if (err instanceof SubstrateUnavailableError) return { kind: 'unavailable' }
      if (err instanceof SubstrateError) return { kind: 'server', status: err.status }
      if (err instanceof HostTargetError) return { kind: 'target' }
      if (err instanceof DomainsApiError) return { kind: 'registrar', status: err.status }
      return null
    },
  }
}

/**
 * `ctx.registrar` (contracts/sdk/official/hosting.ts): the domains bought through eigenEnterprise
 * (EE_DOMAINS_*, the control plane's per-box token) and the registrant form's prefill. The env and
 * the company name are read when first called.
 */
export function officialSdkRegistrar(): Sdk.ModuleRegistrar {
  const config = async () => (await import('$lib/server/domains/env')).domainsFromEnv()
  return {
    configured: async () => (await config()) !== null,
    bought: async () => {
      const c = await config()
      return c ? domainsClient(c).list() : []
    },
    registrantDefaults: async (person) => (await import('$lib/server/domains/registrant-defaults')).registrantDefaults(person),
  }
}

/**
 * The SDK page actions (contracts/sdk/official/pages.ts, appended): a settings click as the core's
 * own settings pages run it (ownerRun: the click is the owner's approval), and refusalReport.
 */
export function bindCorePageActions(): void {
  bindPageActions({
    runAsClick: async (userId, tool, input) => (await import('$lib/server/website/owner-run')).ownerRun({ id: userId }, tool, input),
    refusalReport: (error, ctx) => refusalReport(error, ctx),
  })
}

export type _SdkConformanceWave4a = [
  // ee's status is what a module is promised (it carries more).
  Assert<EeStatus extends Sdk.HostingStatus ? true : false>,
  Assert<Equal<Sdk.RegistrantDefaults, import('$lib/domains/registrant-defaults').RegistrantDefaults>>,
  Assert<Equal<Sdk.PageErrorReport, import('$lib/errors/agent-report').ErrorReport>>,
  Assert<Equal<typeof Sdk.EMAIL_MAIL_DOMAINS_PORT, 'email.mail-domains'>>,
]

// ── appended (repos on the SDK): GitHub, legacy keys, the company ─────────────
// (Imports of this block sit here, appended; ES imports are hoisted.)
import { createHash } from 'node:crypto'
import type * as CoreGitHub from '$lib/server/github/token-client'
import { readTarGz, type TarEntry, type TarHeader } from '$lib/server/github/tar'
import { createGitHubTokenClient, sweepTarballs } from '$lib/server/github/token'
import type { llmChatCompletion } from '$lib/server/llm/llm-client'

/**
 * `ctx.github` (contracts/sdk/official/github.ts): the core's read-only token client, tarball reader
 * and sweeper. The host supplies `fetch` and the GitHub origins; GITHUB_TOKEN_API_BASE_URL and
 * GITHUB_CODELOAD_BASE_URL are the e2e mock GitHub's test seams (as before, when repos read them).
 */
export const officialSdkGitHub: Sdk.ModuleGitHub = {
  tokenClient: (o) =>
    createGitHubTokenClient({
      ...o,
      fetch,
      apiBase: process.env.GITHUB_TOKEN_API_BASE_URL?.trim() || 'https://api.github.com',
      codeloadOrigin: process.env.GITHUB_CODELOAD_BASE_URL?.trim() || 'https://codeload.github.com',
    }),
  readTarGz: (filePath, opts) => readTarGz(filePath, opts),
  sweepTarballs: (dir, olderThanMs, now) => sweepTarballs(dir, olderThanMs, now),
}

/**
 * The purposes each module derived keys for from TENANT_MASTER_KEY before the SDK (core history,
 * like LEGACY_MODULE_TABLES): `ctx.keys` derives only these, and only for that module.
 */
export const LEGACY_KEY_PURPOSES: Readonly<Record<string, readonly string[]>> = {
  // modules/repos/seal.ts: the pasted GitHub tokens (drizzle/0134_repos.sql)
  repos: ['repo-source-token'],
  // modules/contribute/share/identity.ts: the install's Ed25519 key, sealed beside the company keys
  contribute: ['contribute-install-key'],
  // modules/calendar/sync/seal.ts: calendar_connections tokens sealed before the host OAuth service
  // (drizzle/0237_calendar_sync.sql), only opened to move them into host grants
  calendar: ['calendar-oauth-token'],
}

/** `ctx.keys` (contracts/sdk/official/keys.ts): sha256(`<purpose>:<master key>`), the derivation those values were sealed with. */
export const officialSdkKeys: Sdk.HostKeys = {
  legacyKey: async (moduleId, purpose) => {
    if (!(LEGACY_KEY_PURPOSES[moduleId] ?? []).includes(purpose))
      throw new Error(`module ${moduleId} has no legacy key "${purpose}" (src/lib/module-host/official-sdk.ts LEGACY_KEY_PURPOSES)`)
    const { env } = await import('$lib/server/env/private-env')
    const master = env.TENANT_MASTER_KEY?.trim()
    if (!master) throw new Error(`TENANT_MASTER_KEY is required for module ${moduleId}'s key "${purpose}"`)
    return createHash('sha256').update(`${purpose}:${master}`, 'utf8').digest()
  },
}

/** `ctx.company` (contracts/sdk/official/company.ts). */
export const officialSdkCompany: Sdk.ModuleCompany = {
  ownerId: async () => (await import('$lib/server/llm/company-provider')).companyOwnerId(),
  outputLanguage: async (personId) => {
    const [{ withDbUser }, { userOutputLanguage }] = await Promise.all([
      import('$lib/server/db'),
      import('$lib/server/llm/user-language'),
    ])
    // Read in the person's own DB session (their preference row), as repos did before.
    return withDbUser(personId, () => userOutputLanguage(personId))
  },
}

export type _SdkConformanceRepos = [
  Assert<Equal<Sdk.GitHubTokenClient, CoreGitHub.GitHubTokenClient>>,
  Assert<Equal<Sdk.GitHubTokenError, CoreGitHub.GitHubTokenError>>,
  Assert<Equal<Sdk.TokenPermission, CoreGitHub.TokenPermission>>,
  Assert<Equal<Sdk.TarHeader, TarHeader>>,
  Assert<Equal<Sdk.TarEntry, TarEntry>>,
  Assert<Sdk.GitHubTokenClientOptions extends Omit<Parameters<typeof createGitHubTokenClient>[0], 'fetch' | 'apiBase' | 'codeloadOrigin'> ? true : false>,
  // JSON mode reaches the gateway: the host's llm.chat forwards the whole input to llmChatCompletion.
  Assert<Pick<Sdk.ChatJsonInput, 'responseFormat'> extends Pick<Parameters<typeof llmChatCompletion>[0], 'responseFormat'> ? true : false>,
  Assert<Equal<Sdk.PageShownError, import('$lib/errors/agent-report').ShownError>>,
]

// ── contacts on the SDK (appended): directory, audit events, mail ─────────────────────────────

/**
 * `ctx.directory` (contracts/sdk/official/directory.ts): member and former-member display names and
 * the member groups, read from the core's members tables. Every service is imported when first called.
 */
export const officialSdkDirectory: Sdk.ModuleDirectory = {
  memberNames: async () => {
    const { dbMemberStore } = await import('$lib/server/members/db-store')
    return new Map((await dbMemberStore.listMembers()).map((m) => [m.id, m.name || m.email]))
  },
  formerMemberNames: async () => (await import('$lib/server/members/former')).formerMemberNames(),
  formerMemberLabel: () => formerMemberLabel(),
  groups: async () => {
    const { dbGroupStore } = await import('$lib/server/members/groups-db-store')
    return (await dbGroupStore.listGroups()).map((g) => ({ id: g.id, name: g.name, memberIds: [...g.memberIds] }))
  // Appended (calendar on the SDK): the members list as Settings shows it, with addresses.
  members: async () => {
    return (await dbMemberStore.listMembers()).map((m) => ({ id: m.id, name: m.name, email: m.email }))
  },
}

/**
 * `ctx.audit` (contracts/sdk/official/audit.ts): a module's event with the principal who caused it,
 * stamped with the module's source. emitKernelEvent refuses a type outside the core event catalog.
 */
export function officialSdkAudit(kernel: Pick<OfficialToolContext, 'eventSink'>): Sdk.ModuleAuditService {
  return {
    emit: async (moduleId, { type, principalId, payload }) => {
      await emitKernelEvent(kernel.eventSink, { type: type as CoreEventType, principalId, source: moduleSource(moduleId), payload })
    },
  }
}

/** `ctx.mail` (contracts/sdk/official/mail.ts): Email's access rules first, then only that mail ($lib/server/mail/mail-with.ts). */
export const officialSdkMail: Sdk.ModuleMail = {
  mailWith: async (personId, addresses, limit) => (await import('$lib/server/mail/mail-with')).liveModuleMail.mailWith(personId, addresses, limit),
}

/** `ctx.time` (contracts/sdk/official/time.ts): the person's zone, else the anchor zone (as Memory's agenda). */
export const officialSdkTime: Sdk.ModuleTime = {
  zoneOf: async (personId) => (await import('$lib/server/memory/user-timezone')).getUserPreferredTimezone(personId),
}

export type _SdkConformanceContacts = [
  // The SDK's member rule is the kernel's.
  Assert<Equal<ReturnType<typeof Sdk.actsAsMember>, ReturnType<typeof import('$lib/kernel/principals').actsAsMember>>>,
  Assert<ToolPrincipal extends Parameters<typeof Sdk.actsAsMember>[0] ? true : false>,
  // The gateway takes a JSON-object reply request as the SDK passes it on.
  Assert<'json_object' extends NonNullable<Parameters<typeof import('$lib/server/llm/llm-client').llmChatCompletion>[0]['responseFormat']> ? true : false>,
  // The gateway's errors carry the names and fields the SDK's predicates read.
  Assert<import('$lib/server/llm/errors').LlmHttpError extends { name: string; status: number } ? true : false>,
]

// ── wave 4a (appended): the box side of product signals, and module decision kinds ─────────────
// The implementations are in ./box-traces.ts (like ./hub-services.ts); context.ts puts them on ctx.
export { officialBoxTraces, officialDecisions } from './box-traces'

export type _SdkConformanceTraces = [
  Assert<Equal<Sdk.TraceHub, import('$lib/ports/contribute').ContributeInstallIdentity['traceHub']>>,
  Assert<import('$lib/ports/contribute').ContributeInstallIdentity extends Sdk.TraceHubPort ? true : false>,
  Assert<Equal<Sdk.BoxTraceServices['provideTick'] extends (tick: infer T) => unknown ? T : never, import('$lib/server/job-queue/module-ticks').ModuleTick>>,
  Assert<Sdk.DecisionKindSpec<{ a: string }, 'x' | 'y'> extends import('$lib/server/decisions/kind').DecisionKindDef<{ a: string }, 'x' | 'y'> ? true : false>,
  Assert<Equal<Sdk.DecisionKindSpec<unknown, string>['status'], import('$lib/server/decisions/kind').DecisionStatus>>,
]

// ── contribute on the SDK (appended): ctx.install ────────────────────────────────────────────

/**
 * `ctx.install` (contracts/sdk/official/install.ts): this install's version, the makers' hub it is
 * configured for, its sealed key directory and purpose-bound seals under TENANT_MASTER_KEY (the
 * master key never leaves the core), the company's name/owner/AI provider and its people's display
 * names. Every server service is imported when first called; env is read at call time.
 */
export function officialInstallServices(
  moduleId: string,
  kernel: Pick<OfficialToolContext, 'eventSink'>,
): Sdk.InstallServices {
  const env = privateEnv as unknown as Record<string, string | undefined>
  return {
    appVersion: APP_VERSION,
    makersHubUrl: () => env.CONTRIBUTE_HUB_URL,
    keysDir: async () => (await import('$lib/server/gitstore/keys')).resolveCompanyKeysDir(env),
    sealer: (purpose) => {
      // Only the purposes the core lists for this module (LEGACY_KEY_PURPOSES, as ctx.keys): a module
      // can never derive another module's key.
      if (!(LEGACY_KEY_PURPOSES[moduleId] ?? []).includes(purpose))
        throw new Error(`module ${moduleId} has no sealing purpose "${purpose}" (src/lib/module-host/official-sdk.ts LEGACY_KEY_PURPOSES)`)
      const master = env.TENANT_MASTER_KEY?.trim()
      if (!master) throw new Error(`TENANT_MASTER_KEY is required to seal ${purpose}`)
      const key = createHash('sha256').update(`${purpose}:${master}`, 'utf8').digest()
      return {
        seal: (plaintext, aad) => encryptEnvelope(plaintext, key, aad),
        open: (sealed, aad) => decryptEnvelope(sealed, key, aad),
      }
    },
    company: {
      name: async () => (await import('$lib/server/overview/sources')).foundingCompanyName(),
      ownerId: async () => (await import('$lib/server/llm/company-provider')).companyOwnerId(),
      providerReady: async () => (await import('$lib/server/llm/provider-ready')).isCompanyProviderReady(),
    },
    people: {
      displayNames: async () => {
        const [{ dbMemberStore }, { formerMemberNames }] = await Promise.all([
          import('$lib/server/members/db-store'),
          import('$lib/server/members/former'),
        ])
        const [members, former] = await Promise.all([dbMemberStore.listMembers(), formerMemberNames()])
        return new Map([...former, ...members.map((x): [string, string] => [x.id, x.name || x.email])])
      },
      formerMemberLabel: () => formerMemberLabel(),
    },
    activity: {
      emit: async (type, principalId, payload) => {
        // emitKernelEvent refuses a type outside the core event catalog.
        await emitKernelEvent(kernel.eventSink, { type: type as CoreEventType, principalId, source: moduleSource(moduleId), payload })
      },
    },
  }
}

export type _SdkConformanceContribute = [
  Assert<Equal<Sdk.InstallTraceHub, import('$lib/traces/transport').TraceHub>>,
  Assert<Equal<NonNullable<Sdk.JsonChatInput['responseFormat']>, NonNullable<Parameters<typeof import('$lib/server/llm/llm-client').llmChatCompletion>[0]['responseFormat']>>>,
]

// ── wave 5 groundwork (appended): presence, chat images, brain intake, access, http, embeds, speech ──
// (Imports of this block sit here, appended; ES imports are hoisted. Each is pure or a registry
// without a database; every database-backed service is imported when first called.)
import type * as CoreAccessTypes from '$lib/server/access/types'
import { AccessError } from '$lib/server/access/types'
import { provideBrainBackfill, type BrainBackfill as CoreBrainBackfill } from '$lib/server/brain/intake/backfill'
import type { ReconcileDeps as CoreReconcileDeps } from '$lib/server/brain/intake/reconcile'
import type { BrainSourceState as CoreBrainSourceState } from '$lib/server/brain/intake/store'
import { parseBrainItemReport, type BrainAudience as CoreBrainAudience, type BrainItem as CoreBrainItem, type BrainItemReport as CoreBrainItemReport } from '$lib/server/brain/intake/types'
import { readBodyWithIdleDeadline, RequestBodyStalledError, requestBodyStalledResponse } from '$lib/server/http/body-deadline'
import { STT_CLIP_MAX_AUDIO_BYTES, STT_CLIP_MAX_SECONDS, STT_MAX_AUDIO_BYTES, sttFormatFromMime } from '$lib/server/llm/stt-audio'
import type { TeamQuestionError } from '$lib/server/memory/team-questions/service'
import type { ShareWhereStore as CoreShareWhereStore } from '$lib/server/presence/share-where'
import { parseWhereReport, type WhereItem as CoreWhereItem, type WhereReport as CoreWhereReport, type WhereView as CoreWhereView } from '$lib/presence/where'
import type { CoworkersPresencePort as CoreCoworkersPresencePort, PresenceBoard as CorePresenceBoard } from '$lib/ports/coworkers'
import type { CoworkerPresenceStatus as CoreCoworkerPresenceStatus } from '$lib/ports/messages'
import type * as PublishedCoworkers from '../../../contracts/sdk/official/published/coworkers/ports'
import type { EmbedPayload } from './embed'

/** `ctx.presence` (contracts/sdk/official/presence.ts): the process's tracker, the stored switches, the where parser. */
export const officialSdkPresence: Sdk.ModulePresence = {
  tracker: async () => (await import('$lib/server/presence')).presence(),
  shareWhere: async () => (await import('$lib/server/presence')).shareWhereStore(),
  parseWhere: (value) => parseWhereReport(value),
}

/** `ctx.chatImages` (contracts/sdk/official/chat-image.ts): the core's compression (sharp), imported when first called. */
export const officialSdkChatImages: Sdk.ModuleChatImages = {
  compress: async (file) => (await import('$lib/server/images/chat-image')).compressChatImage(file),
}

/** `ctx.brainIntake` (contracts/sdk/official/brain-intake.ts): the backfill registry, the live reconcile, the report parser. */
export const officialSdkBrainIntake: Sdk.HostBrainIntake = {
  provideBackfill: (moduleId, backfill) => provideBrainBackfill(moduleId, backfill),
  reconcile: async (deps) => (await import('$lib/server/brain/intake/reconcile')).reconcileSources(deps),
  parseReport: (report) => parseBrainItemReport(report),
}

/**
 * `ctx.access` (contracts/sdk/official/access.ts): the core's access contract over its Postgres store
 * and kernel audit ($lib/server/access), imported when first called; `grantsOn` is the store's
 * company-level read (what the brain reconcile reads, no actor).
 */
export const officialSdkAccess: Sdk.ModuleAccess = {
  canAccess: async (u, t, id, level, chain) => (await import('$lib/server/access')).access.canAccess(u, t, id, level, chain),
  canAccessMany: async (u, t, ids, level) => (await import('$lib/server/access')).access.canAccessMany(u, t, ids, level),
  listGrants: async (a, t, id, chain) => (await import('$lib/server/access')).access.listGrants(a, t, id, chain),
  setGrants: async (a, t, id, grants, chain) => (await import('$lib/server/access')).access.setGrants(a, t, id, grants, chain),
  initializeGrants: async (c, t, id, grants, chain) => (await import('$lib/server/access')).access.initializeGrants(c, t, id, grants, chain),
  grantsOn: async (targets) => (await import('$lib/server/access/db-store')).dbAccessStore.grantsOn(targets),
  registerResourceResolver: async (t, resolve, resolveMany) =>
    (await import('$lib/server/access')).registerResourceResolver(t, resolve, resolveMany),
  errorCode: (err) => (err instanceof AccessError ? err.code : null),
}

/** `ctx.http` (contracts/sdk/official/routes.ts): request bodies with the core's idle deadline. */
export const officialSdkHttp: Sdk.ModuleHttp = {
  readBodyWithIdleDeadline: (request, read, opts) => readBodyWithIdleDeadline(request, read, opts),
  isStalled: (err) => err instanceof RequestBodyStalledError,
  stalledResponse: () => requestBodyStalledResponse(),
}

/** `ctx.embeds` (contracts/sdk/official/routes.ts): another module's embed for this page's load ($lib/module-host/embed). */
export const officialSdkEmbeds: Sdk.ModuleEmbeds = {
  // The endpoint host passes SvelteKit's whole event; the SDK types only the part a module reads.
  load: async (event, fullName) =>
    (await import('./embed')).loadEmbed(event as unknown as Parameters<typeof import('./embed').loadEmbed>[0], fullName),
}

/** `ctx.speech` (contracts/sdk/official/llm.ts): the core's STT through the gateway, the upload reader and limits. */
export const officialSdkSpeech: Sdk.ModuleSpeech = {
  readAudioUpload: async (request, maxBytes) =>
    (await import('$lib/server/llm/audio-upload')).readAudioUpload(request, maxBytes, sttFormatFromMime),
  formatFromMime: (mime) => sttFormatFromMime(mime),
  limits: { maxAudioBytes: STT_MAX_AUDIO_BYTES, clipMaxSeconds: STT_CLIP_MAX_SECONDS, clipMaxAudioBytes: STT_CLIP_MAX_AUDIO_BYTES },
  transcribe: async (input) =>
    (await import('$lib/server/llm/stt-client')).transcribeAudio(
      input as Parameters<typeof import('$lib/server/llm/stt-client').transcribeAudio>[0],
    ),
}

/** Both directions assignable (structural sameness where one side is a Pick or an inline copy). */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false

export type _SdkConformanceWave5 = [
  Assert<Same<Sdk.WhereItem, CoreWhereItem>>,
  Assert<Same<Sdk.WhereReport, CoreWhereReport>>,
  Assert<Same<Sdk.WhereView, CoreWhereView>>,
  Assert<Same<Sdk.ShareWhereStore, CoreShareWhereStore>>,
  Assert<Same<Sdk.BrainAudience, CoreBrainAudience>>,
  Assert<Same<Sdk.BrainItem, CoreBrainItem>>,
  Assert<Same<Sdk.BrainItemReport, CoreBrainItemReport>>,
  Assert<Same<Sdk.BrainSourceState, CoreBrainSourceState>>,
  Assert<Same<Sdk.BrainBackfill, CoreBrainBackfill>>,
  // What a module asks reconcile for is the core's deps without the database handle.
  Assert<Same<Sdk.BrainReconcileDeps, Omit<CoreReconcileDeps, 'db'>>>,
  Assert<Same<Sdk.AccessResourceType, CoreAccessTypes.ResourceType>>,
  Assert<Same<Sdk.AccessLevel, CoreAccessTypes.AccessLevel>>,
  Assert<Same<Sdk.AccessSubject, CoreAccessTypes.Subject>>,
  Assert<Same<Sdk.AccessGrant, CoreAccessTypes.Grant>>,
  Assert<Same<Sdk.AccessErrorCode, CoreAccessTypes.AccessError['code']>>,
  Assert<Same<Sdk.TeamQuestionErrorCode, TeamQuestionError['code']>>,
  Assert<EmbedPayload extends Sdk.ModuleEmbedPayload ? true : false>,
  // Co-workers' published presence port is the core's.
  Assert<Same<PublishedCoworkers.CoworkerPresenceStatus, CoreCoworkerPresenceStatus>>,
  Assert<Same<PublishedCoworkers.PresenceBoard, CorePresenceBoard>>,
  Assert<Same<PublishedCoworkers.CoworkersPresencePort, CoreCoworkersPresencePort>>,
]

// ── calendar on the SDK (appended): ctx.jobs, ctx.oauthKept ──────────────────────────────────────

/**
 * The per-person job types each module queues and handles (contracts/sdk/official/jobs.ts): a module
 * can never queue or handle another's. Each is a value of the queue's job-type enum (brain.schema.ts).
 */
export const MODULE_JOB_TYPES: Readonly<Record<string, readonly import('$lib/server/db/schema').UserJobType[]>> = {
  // modules/calendar/mail-scan.ts: read one received mail for an appointment (drizzle/0140, 0190)
  calendar: ['calendar_mail_proposal'],
}

function moduleJobType(moduleId: string, jobType: string): import('$lib/server/db/schema').UserJobType {
  const allowed = MODULE_JOB_TYPES[moduleId] ?? []
  const found = allowed.find((t) => t === jobType)
  if (!found) throw new Error(`module ${moduleId} has no job type "${jobType}" (src/lib/module-host/official-sdk.ts MODULE_JOB_TYPES)`)
  return found
}

/** `ctx.jobs` (contracts/sdk/official/jobs.ts): the core's per-person queue and its module handlers. */
export const officialSdkJobs: Sdk.HostJobs = {
  enqueue: async (moduleId, job) => {
    const jobType = moduleJobType(moduleId, job.jobType)
    const { enqueueUserJob } = await import('$lib/server/job-queue/enqueue')
    return enqueueUserJob({ userId: job.userId, jobType, runAfter: job.runAfter, dedupeKey: job.dedupeKey, payload: job.payload })
  },
  provideHandler: (moduleId, jobType, handler) => provideModuleJobHandler(moduleJobType(moduleId, jobType), handler),
}

/**
 * `ctx.oauthKept` (contracts/sdk/official/oauth.ts): the host OAuth service for a module that keeps
 * the callback URLs it had before it (registered at the provider), with onConnected and the import
 * of the access it stored itself.
 */
export const officialSdkOAuthKept: Sdk.ModuleOAuthKept = {
  client: (moduleId, declaration) => hostOAuthLive().client(moduleId, declaration),
  callbackLocation: async (input) => (await import('$lib/server/oauth/callback')).oauthCallbackLocation(input),
}

export type _SdkConformanceCalendar = [
  // The SDK's job shape is the queue's.
  Assert<Equal<Sdk.ModuleJob, import('$lib/server/job-queue/module-jobs').ModuleJob>>,
  // The kept OAuth declaration and import are the host service's.
  Assert<Equal<Sdk.OAuthImportGrant, import('$lib/server/oauth/service').ImportGrantInput>>,
  Assert<Sdk.OAuthDeclarationKept extends import('$lib/server/oauth').OAuthDeclaration ? true : false>,
  Assert<import('$lib/server/oauth').OAuthClient extends Sdk.ModuleOAuthClientKept ? true : false>,
  // A calendar kind spec is a core kind definition once its task is an AI-usage task id.
  Assert<Omit<Sdk.DecisionKindSpecFull<{ a: string }, 'x' | 'y'>, 'task'> extends Omit<import('$lib/server/decisions/kind').DecisionKindDef<{ a: string }, 'x' | 'y'>, 'task'> ? true : false>,
]

// ── co-workers on the SDK (appended): the agent runtime (ctx.agentRuntime) ─────────────────────
// (Imports of this block sit here, appended; ES imports are hoisted. Every service is imported when first called.)
import type { AgentConfig as CoreAgentConfig, CoworkerSource as CoreCoworkerSource } from '$lib/kernel/agent'
import type { AgentRuntimeHost as CoreAgentRuntimeHost } from '$lib/server/agent/runtime-host'

/**
 * `ctx.agentRuntime` (contracts/sdk/official/agent-runtime.ts): the process's agent runtime boot
 * provides ($lib/server/agent/runtime-host), the modules-ready signal, the shutdown signal, the slot
 * source, cost traces, the cost ledger, the member daily cap and a person's own database session —
 * the core paths co-workers' turns, rhythms and event reactions ran on before, unchanged.
 */
export const officialSdkAgentRuntime: Sdk.ModuleAgentRuntimeService = {
  runtime: async () => {
    const runtime: CoreAgentRuntimeHost = await (await import('$lib/server/agent/runtime-host')).agentRuntime()
    return runtime satisfies Sdk.ModuleAgentRuntime
  },
  modulesReady: async () => (await import('./mount-table')).officialModulesReady(),
  onShutdown: (label, stop) => {
    // The shutdown registry is in-memory (no database); imported when first called like the rest.
    let undo: (() => void) | null = null
    let undone = false
    void import('$lib/server/shutdown').then(({ onShutdownSignal }) => {
      if (!undone) undo = onShutdownSignal(label, stop)
    })
    return () => {
      undone = true
      undo?.()
    }
  },
  aiSource: async () => (await import('$lib/server/llm/slots')).companySlotSource(null),
  inTrace: async (groupId, fn) => (await import('$lib/server/activity/trace-context')).runWithTrace(groupId, fn),
  traceCostUsd: async (agentUserId, groupId) => {
    const [{ withDbUser }, { aggregateActivityCostByGroupId }] = await Promise.all([
      import('$lib/server/db'),
      import('$lib/server/activity/trace-cost'),
    ])
    return (await withDbUser(agentUserId, (db) => aggregateActivityCostByGroupId(db, agentUserId, groupId))).totalUsd
  },
  spentUsdToday: async (userId) => (await import('$lib/server/agent/ledger-spend')).ledgerSpentUsdToday(userId),
  memberCapRefusal: async (userId) => {
    const [{ withDbUser }, { assertGatewayCallWithinMemberDailyCap }, { LlmDailyCapError }] = await Promise.all([
      import('$lib/server/db'),
      import('$lib/server/llm/member-daily-cap'),
      import('$lib/server/llm/errors'),
    ])
    try {
      await withDbUser(userId, () => assertGatewayCallWithinMemberDailyCap(userId))
      return null
    } catch (err) {
      if (err instanceof LlmDailyCapError) return err.message
      throw err
    }
  },
  asUser: async (userId, fn) => (await import('$lib/server/db')).withDbUser(userId, () => fn()),
  // ── co-workers step 2: identity (core tables), avatars, models, failures, tasks, company, ports ──
  identity: lazyIdentityStore(),
  avatars: {
    exists: async (sha256) => (await import('$lib/server/profile/avatar')).avatarBlobs().has(sha256),
    store: async () => (await import('$lib/server/profile/avatar')).avatarBlobs(),
    stage: async (bytes, contentType, store) => (await import('$lib/server/profile/avatar')).stageCoworkerAvatar(bytes, contentType, store),
  },
  models: {
    chatModels: () => chatModels(),
    notInChatPool: (model) => (isPoolModel('chat', model) ? null : new ModelNotInPoolError('chat', model).message),
    recommendedChat: (provider) => recommendedModel('chat', provider),
  },
  modelFailures: {
    facing: (message, eigenInference) => facingErrorMessage(message, { eigenInference }),
    emptyReply: (err) => {
      const empty = findEmptyReplyError(err)
      return empty ? emptyReplySentence(empty.emptyCause) : null
    },
    noText: () => emptyReplySentence('no_text'),
  },
  tasks: {
    read: async (coworkerId, taskId) => {
      const [{ assignedTaskDeps }, { getTask, AssignedTaskError }] = await Promise.all([
        import('$lib/server/memory/assigned-tasks/live'),
        import('$lib/server/memory/assigned-tasks/service'),
      ])
      try {
        return await getTask(await assignedTaskDeps(), coworkerId, taskId)
      } catch (err) {
        if (err instanceof AssignedTaskError && err.code === 'not_found') return null
        throw err
      }
    },
    forbidden: (message) => new AssignedTaskError('forbidden', message),
    outsideRequest: (fn) =>
      requestScopeAsyncLocal.exit(() =>
        appDbAsyncLocal.exit(() => appReservedSqlAsyncLocal.exit(() => tenantUserAsyncLocal.exit(() => billingUserAsyncLocal.exit(fn)))),
      ),
  },
  companyContext: async (coworkerId) => {
    const [{ foundingCompanyName, foundingInterviewAnswers }, { withDbUser }] = await Promise.all([
      import('$lib/server/overview/sources'),
      import('$lib/server/db'),
    ])
    return withDbUser(coworkerId, async () => {
      const answers = await foundingInterviewAnswers()
      const answer = (key: string) => answers[key]?.trim() || null
      return { name: await foundingCompanyName(), profile: answer('positioning'), brandVoice: answer('tone') }
    })
  },
  memberRole: async (userId) => (await import('$lib/server/auth/user-role')).getUserRole(userId),
  schedules: {
    validate: (input) => {
      try {
        return { ok: true, schedule: validateSchedule(input) }
      } catch (err) {
        if (err instanceof ReminderScheduleError) return { ok: false, error: err.message }
        throw err
      }
    },
    next: (s, after) => nextOccurrence(s, after),
    due: (s, handledThrough, now) => dueOccurrences(s, handledThrough, now),
  },
  onPortChange: (name, fn) => onPortChange(name, fn),
}

// co-workers step 2: pure core helpers the agent-runtime service hands through (no database at import).
import { AssignedTaskError } from '$lib/server/memory/assigned-tasks/service'
import { appDbAsyncLocal, appReservedSqlAsyncLocal, requestScopeAsyncLocal } from '$lib/server/db/context'
import { billingUserAsyncLocal, tenantUserAsyncLocal } from '$lib/server/db/tenant-context'
import { facingErrorMessage } from '$lib/server/llm/eigen-inference-facing'
import { emptyReplySentence, findEmptyReplyError } from '$lib/server/llm/empty-reply'
import { chatModels, isPoolModel, ModelNotInPoolError, recommendedModel } from '$lib/server/llm/model-pool'
import { dueOccurrences, nextOccurrence, ReminderScheduleError, validateSchedule } from '$lib/server/memory/reminders/schedule'
import { onPortChange } from './ports'

/** The core's identity store (auth pool), imported when first called (the module host loads without a database in the CLI). */
function lazyIdentityStore(): Sdk.CoworkerIdentityStore {
  const store = async () => (await import('$lib/server/coworkers/identity-store')).dbCoworkerIdentityStore
  return {
    listMembers: async () => (await store()).listMembers(),
    listPositions: async () => (await store()).listPositions(),
    listProfiles: async () => (await store()).listProfiles(),
    coworkerUser: async (id) => (await store()).coworkerUser(id),
    slugTaken: async (slug) => (await store()).slugTaken(slug),
    insertCoworker: async (input) => (await store()).insertCoworker(input),
    updateCoworker: async (id, patch) => (await store()).updateCoworker(id, patch),
    upsertPosition: async (row) => (await store()).upsertPosition(row),
    markRemoved: async (id, at, by, reparentTo) => (await store()).markRemoved(id, at, by, reparentTo),
    transaction: async (fn) => (await store()).transaction(fn),
  }
}

export type _SdkConformanceCoworkersIdentity = [
  Assert<Same<Sdk.CoworkerIdentityMember['role'], import('$lib/server/auth/roles').MemberRole>>,
  Assert<Same<Sdk.CoworkerIdentityMember['kind'], import('$lib/server/db/auth.schema').UserKind>>,
  Assert<Same<Sdk.CoworkerStagedAvatar, import('$lib/server/profile/avatar').StagedAvatar>>,
  Assert<import('$lib/server/memory/assigned-tasks/service').AssignedTaskView extends Sdk.CoworkerAssignedTask ? true : false>,
  Assert<Same<Sdk.CoworkerTaskEvent, import('$lib/server/memory/assigned-tasks/service').CoworkerTaskEvent>>,
  Assert<Same<Parameters<Sdk.CoworkerModels['recommendedChat']>[0], import('$lib/server/llm/model-pool').PoolProvider>>,
  Assert<Same<Sdk.CoworkerWeekday, import('$lib/server/memory/reminders/schedule').Weekday>>,
  Assert<Same<Sdk.CoworkerWeeklySchedule, import('$lib/server/memory/reminders/schedule').WeeklySchedule>>,
]

export type _SdkConformanceCoworkers = [
  // What a module hands the runtime is a kernel agent config / source.
  Assert<Sdk.ModuleAgentConfig extends CoreAgentConfig ? true : false>,
  Assert<Sdk.ModuleAgentSource extends CoreCoworkerSource ? true : false>,
  // The kernel's runtime is what the SDK describes.
  Assert<CoreAgentRuntimeHost extends Sdk.ModuleAgentRuntime ? true : false>,
  Assert<Same<Sdk.ModuleAiSource, import('$lib/server/llm/slots').SlotSource>>,
]

export type _SdkConformanceCoworkerPrincipal = [
  Assert<Same<ReturnType<typeof Sdk.coworkerPrincipal>, ReturnType<typeof import('$lib/kernel/principals').coworkerPrincipal>>>,
]

// ── co-workers on the SDK, step 2 (appended): the module's consumer copy of Messages' port types
// equals the core's until Messages publishes them (the messages wave).
export type _SdkConformanceCoworkersMessages = [
  Assert<Same<import('../../../modules/coworkers/server/messages-types').MessagesChat, import('$lib/ports/messages').MessagesChat>>,
  Assert<Same<import('../../../modules/coworkers/server/messages-types').MessagesLive, import('$lib/ports/messages').MessagesLive>>,
  Assert<Same<import('../../../modules/coworkers/server/messages-types').StreamFrame, import('$lib/ports/messages').StreamFrame>>,
  Assert<Same<import('../../../modules/coworkers/server/messages-types').CoworkerPresencePort, import('$lib/ports/messages').CoworkerPresencePort>>,
]

export type _SdkConformanceCoworkersAvatar = [
  Assert<Same<typeof Sdk.AVATAR_ROUTE, typeof import('$lib/profile/profile').AVATAR_ROUTE>>,
  Assert<Same<typeof Sdk.avatarUrl, typeof import('$lib/profile/profile').avatarUrl>>,
]

// ── co-workers on the SDK, step 3 (appended): a page click as the person (pages.ts PagePersonRun) ──
import { bindPagePersonRun } from '../../../contracts/sdk/official/pages'

/** The org chart pages' runner (src/lib/server/org/person-run.ts): real roles; an owner's/admin's click approves its own request. */
export function bindCorePagePersonRun(): void {
  bindPagePersonRun({
    run: async (userId, tool, input) => (await import('$lib/server/org/person-run')).personRun({ id: userId }, tool, input),
  })
}

export type _SdkConformanceCoworkersPages = [
  Assert<Same<Sdk.PagePersonRun['run'], (userId: string, tool: string, input: unknown) => Promise<unknown>>>,
]
