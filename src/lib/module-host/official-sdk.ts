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
  // modules/website/github/store.ts: the GitHub App's credentials, sealed in github_connection (drizzle/0085)
  website: ['github-app-credentials'],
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

export type _SdkConformanceWave4a = [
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

// ── website on the SDK (appended): ctx.server, ctx.github.app, ctx.brain, ctx.companySite,
// ctx.apiKeys, ctx.auditTrail, ctx.decisions.decideJudged ─────────────────────────────────────
// (Imports of this block sit here, appended; ES imports are hoisted.)
import * as DomainTargets from '$lib/server/domains/targets'
import { GitHubApi, GitHubApiError } from '$lib/server/github/api'
import { githubAppJwt } from '$lib/server/github/jwt'

/**
 * `ctx.server` (contracts/sdk/official/hosting.ts, appended): ee's app, source and secret calls (the
 * box's control socket, made at the first call), per-app usage, the hostname-target rule over the
 * module's own ee (src/lib/server/domains/targets.ts, the one rule Settings › Domains uses too) and
 * the app's database pools. Every server service is imported when first called.
 */
export function officialSdkServer(): Sdk.ModuleServer {
  let made: EeClient | null = null
  const client = (): EeClient => (made ??= new EeClient())
  // The module's ee answers what the core's client answers (proved below): the rule reads it as such.
  const asTargetsEe = (ee: Sdk.TargetsEe) => ee as unknown as DomainTargets.TargetsEe
  return {
    ee: () => client(),
    usage: async (workload) => (await import('$lib/server/ee/usage')).fetchAppUsage(workload),
    eeFailureOf: (err) => {
      if (err instanceof SubstrateUnavailableError) return { kind: 'unavailable', message: err.message }
      if (err instanceof SubstrateError) return { kind: 'server', status: err.status, type: err.type, body: err.body, message: err.message }
      return null
    },
    planTarget: (status, host, shows) => DomainTargets.planTarget(status as EeStatus, host, shows),
    setTarget: (ee, i) => DomainTargets.setTarget(asTargetsEe(ee), i),
    removeTarget: (ee, i) => DomainTargets.removeTarget(asTargetsEe(ee), i),
    readStatus: (ee) => DomainTargets.readStatus(ee as Pick<EeClient, 'status'>),
    describeShows: (s) => DomainTargets.describeShows(s),
    sameShows: (a, b) => DomainTargets.sameShows(a, b),
    pools: async () => {
      const { requestPoolGate, backgroundPoolGate } = await import('$lib/server/db')
      return [requestPoolGate.stats(), backgroundPoolGate.stats()]
    },
    // $env/dynamic/private's ORIGIN, as the website read it (the private env is the process env).
    consoleOrigin: () => (privateEnv as unknown as Record<string, string | undefined>).ORIGIN,
  }
}

/** `ctx.github.app` (contracts/sdk/official/github.ts, appended): the core's GitHub App REST client. */
export const officialSdkGitHubApp: Sdk.ModuleGitHubApp = {
  api: () => new GitHubApi(),
  apiFailureOf: (err) =>
    err instanceof GitHubApiError
      ? { status: err.status, path: err.path, githubMessage: err.githubMessage, rateLimited: err.rateLimited, rateLimitReset: err.rateLimitReset }
      : null,
  appJwt: (appId, privateKeyPem, now) => githubAppJwt(appId, privateKeyPem, now),
}

/** `ctx.brain` (contracts/sdk/official/brain.ts): the brain intake's port and backfill registry; `brainOf(ctx)` names the module. */
export const officialSdkBrain: Sdk.ModuleBrainService = {
  report: async (_moduleId, reports) => (await import('$lib/server/brain/intake/port')).reportToBrain(reports),
  liveVersions: async (moduleId, sourceKind) => {
    const [{ brainIntakeDb }, { liveSourceVersions }] = await Promise.all([
      import('$lib/server/brain/intake/port'),
      import('$lib/server/brain/intake/store'),
    ])
    return liveSourceVersions(await brainIntakeDb(), moduleId, sourceKind)
  },
  provideBackfill: (moduleId, backfill) => provideBrainBackfill(moduleId, backfill),
}
import { provideBrainBackfill } from '$lib/server/brain/intake/backfill'

/**
 * `ctx.companySite` (contracts/sdk/official/company.ts, appended): the founding interview as the
 * welcome wizard runs it (foundCompanyWebsite on the booted app's registry and journeys), the
 * onboarding skip, and the active brand visual set's tokens.
 */
export const officialSdkCompanySite: Sdk.ModuleCompanySite = {
  found: async (principal, answers) => {
    const [{ bootApp }, founding] = await Promise.all([import('$lib/server/boot'), import('$lib/server/onboarding/founding')])
    const boot = await bootApp()
    try {
      return await founding.foundCompanyWebsite({
        registry: boot.kernel.registry,
        journeys: boot.journeys,
        eventSink: boot.kernel.eventSink,
        sessionId: `tool:${principal.id}`,
        principal: principal as ToolPrincipal,
        answers,
      })
    } catch (err) {
      if (err instanceof founding.AlreadyFoundedError) throw new KernelError('invalid_input', err.message)
      throw err
    }
  },
  skipFounding: async (principalId) => (await import('$lib/server/onboarding/assisted')).skipWebsiteFounding(principalId),
  visualTokens: async () => (await import('$lib/server/brand-theme/active-visual-set')).findActiveVisualTokens(),
}

/** `ctx.apiKeys` (contracts/sdk/official/auth.ts, appended): mail-only user_api_key rows (only their hash is kept). */
export const officialSdkApiKeys: Sdk.ModuleApiKeys = {
  mintMailKey: async ({ userId, name }) => {
    const [{ generateApiKey }, { getDb }, { userApiKey }] = await Promise.all([
      import('$lib/server/api-keys/api-key-utils'),
      import('$lib/server/db'),
      import('$lib/server/db/schema'),
    ])
    const { raw, prefix, hash } = generateApiKey()
    const [row] = await getDb()
      .insert(userApiKey)
      .values({ userId, name, keyPrefix: prefix, keyHash: hash, mailSend: true, mcp: false })
      .returning({ id: userApiKey.id })
    return { id: row.id, raw }
  },
  revoke: async (id) => {
    const [{ eq }, { getDb }, { userApiKey }] = await Promise.all([
      import('drizzle-orm'),
      import('$lib/server/db'),
      import('$lib/server/db/schema'),
    ])
    await getDb().update(userApiKey).set({ isActive: false }).where(eq(userApiKey.id, id))
  },
}

/** `ctx.auditTrail` (contracts/sdk/official/audit.ts, appended): the newest tool.executed rows. */
export const officialSdkAuditTrail: Sdk.ModuleAuditTrail = {
  toolEvents: async (limit) => {
    const [{ getDb }, { listKernelEvents }] = await Promise.all([
      import('$lib/server/db'),
      import('$lib/server/activity/kernel-events'),
    ])
    return listKernelEvents(getDb(), { types: ['tool.executed'], limit })
  },
}

/**
 * `ctx.decisions.decideJudged` (contracts/sdk/official/decisions.ts, appended): decide() with the
 * module's current judge, for a kind in the core's catalog (modules/decision-kinds.ts).
 */
export const officialSdkJudgedDecide: Sdk.JudgedDecide = async <I, C extends string>(
  spec: Sdk.DecisionKindSpec<I, C>,
  input: I,
  opts: { requestedBy: string; judge: { current: () => Promise<C> } },
) => {
  const [{ DECISION_KINDS }, { decide }] = await Promise.all([
    import('../../../modules/decision-kinds'),
    import('$lib/server/decisions/decide'),
  ])
  const kind = DECISION_KINDS.get(spec.id)
  if (!kind || kind.module !== spec.module)
    throw new Error(`Decision kind "${spec.id}" of module ${spec.module} is not in the core's catalog (modules/decision-kinds.ts)`)
  const r = await decide(kind, input, { requestedBy: opts.requestedBy, judge: { current: opts.judge.current } })
  return r.outcome === 'decided'
    ? { outcome: 'decided' as const, choice: r.choice as C, source: r.source }
    : { outcome: r.outcome }
}

export type _SdkConformanceWebsite = [
  // ee: the module's view is the core's own client and status.
  Assert<EeClient extends Sdk.ModuleEe ? true : false>,
  Assert<Equal<Sdk.EeStatusView, EeStatus>>,
  Assert<Equal<Sdk.EeAppContract, import('$lib/server/ee/client').AppContract>>,
  Assert<Equal<Sdk.EeCatalog, import('$lib/server/ee/client').Catalog>>,
  Assert<Equal<Sdk.EeRepoContract, import('$lib/server/ee/client').RepoContract>>,
  Assert<Equal<Sdk.EeSourceTree, import('$lib/server/ee/client').SourceTree>>,
  Assert<Equal<Sdk.EeEvent, import('$lib/server/ee/client').EeEvent>>,
  Assert<Equal<Sdk.EeDeploy, import('$lib/server/ee/client').EeDeploy>>,
  Assert<Equal<Sdk.EeBackupStatus, import('$lib/server/ee/client').BackupStatus>>,
  Assert<Equal<Sdk.EeAppUsage, import('$lib/server/ee/usage').AppUsage>>,
  Assert<Equal<Sdk.ServerPoolStats, import('$lib/server/db/pool-gate').PoolStats>>,
  // A module's TargetsEe is what the rule calls.
  Assert<DomainTargets.TargetsEe extends Sdk.TargetsEe ? true : false>,
  // GitHub App.
  Assert<GitHubApi extends Sdk.GitHubAppApi ? true : false>,
  Assert<Equal<Sdk.GitHubAppRepo, import('$lib/server/github/api').Repo>>,
  Assert<Equal<Sdk.GitHubAppCredentials, import('$lib/server/github/api').GitHubCredentials>>,
  Assert<Equal<Sdk.GitHubManifestConversion, import('$lib/server/github/api').ManifestConversion>>,
  // Brain intake.
  Assert<Equal<Sdk.BrainItemReport, import('$lib/server/brain/intake/types').BrainItemReport>>,
  // Founding and the public look.
  Assert<Equal<Sdk.FoundingAnswers, import('$lib/server/onboarding/founding').FoundingInterviewAnswers>>,
  Assert<Equal<Sdk.FoundingResult, import('$lib/server/onboarding/founding').FoundingRecordResult>>,
  Assert<Equal<Sdk.CompanyVisualTokens, import('$lib/server/brand-theme/active-visual-set').ActiveVisualTokens>>,
  // The audit trail.
  Assert<import('$lib/kernel/events').KernelEvent extends Sdk.AuditTrailEvent ? true : false>,
  // The SDK's principal rules are the kernel's.
  Assert<ReturnType<typeof Sdk.principalRef> extends ReturnType<typeof import('$lib/kernel/principals').principalRef> ? true : false>,
]
