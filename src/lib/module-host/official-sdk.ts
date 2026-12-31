import type postgres from 'postgres'
import type * as Sdk from '../../../contracts/sdk/official'
import type * as BrandThemeSdk from '../../../contracts/sdk/official/brand-theme'
import { bindOfficialHost } from '../../../contracts/sdk/official/host'
import { bindPageHost } from '../../../contracts/sdk/official/pages'
import { bindPageActions } from '../../../contracts/sdk/official/pages'
import { bindReaderLocaleHost } from '../../../contracts/sdk/official/reader-locale'
import { liveReaderLocaleReads, readerLocaleHost } from '$lib/server/i18n/reader-locale'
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
    problemStatus: (code) => new KernelError(code as KernelErrorCode, '').toProblemJson().status,
  })
}

/** The SDK part of one module's context. `db` is the module's own connection (throws where there is none). */
export type OfficialSdkServices = Pick<Sdk.OfficialModuleContext, 'moduleId' | 'events' | 'data' | 'people' | 'llm' | 'push'> & {
  /** Background ticks, this server's origin and the relay protocol (contracts/sdk/official/hub.ts, read with hubServices(ctx)). */
  hub: Sdk.HubServices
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
      // messages on the SDK (appended): the person's devices, and closing a notification everywhere.
      hasDevice: async (personId) => (await import('$lib/server/push/person')).personHasPush(personId),
      clear: async (personId, { tag, badge }) => {
        await (await import('$lib/server/push/person')).pushToPerson(personId, { clear: tag, badge })
      },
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

/**
 * The SDK reader-locale host (contracts/sdk/official/reader-locale.ts, coreApi 1.12.0): the language a
 * module's server text is written in (src/lib/server/i18n/reader-locale.ts). Bound with the page host.
 */
export function bindCoreReaderLocaleHost(): void {
  bindReaderLocaleHost(readerLocaleHost(liveReaderLocaleReads))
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
    // coreApi 1.9.0: eigenEnterprise's DataForSEO account through the Cloud (src/lib/server/seo-data); the box token stays here.
    dataforseo: {
      available: async () => (await import('$lib/server/seo-data')).hostedDataForSeo.available(),
      send: async (req) => (await import('$lib/server/seo-data')).hostedDataForSeo.send(req),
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
    // co-workers on the SDK: the org chart pages' runner (real roles; an owner's/admin's click approves its own request)
    runAsPerson: async (userId, tool, input) => (await import('$lib/server/org/person-run')).personRun({ id: userId }, tool, input),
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
  // Display names: privacy mode masks a hidden person and never falls back to an address (no viewer here).
  memberNames: async () => {
    const [{ dbMemberStore }, { livePrivacy }] = await Promise.all([import('$lib/server/members/db-store'), import('$lib/server/privacy')])
    const [members, privacy] = await Promise.all([dbMemberStore.listMembers(), livePrivacy(null)])
    return new Map(members.map((m) => [m.id, privacy.displayName(m)]))
  },
  formerMemberNames: async () => (await import('$lib/server/members/former')).formerMemberNames(),
  formerMemberLabel: () => formerMemberLabel(),
  groups: async () => {
    const { dbGroupStore } = await import('$lib/server/members/groups-db-store')
    return (await dbGroupStore.listGroups()).map((g) => ({ id: g.id, name: g.name, memberIds: [...g.memberIds] }))
  },
  // Appended (calendar on the SDK; picture route and kind added for messages and calls): the members
  // list as Settings shows it, with addresses.
  members: async () => {
    const [{ dbMemberStore }, { avatarUrl, isAvatarSha }] = await Promise.all([
      import('$lib/server/members/db-store'),
      import('$lib/profile/profile'),
    ])
    return (await dbMemberStore.listMembers()).map((m) => ({
      id: m.id,
      name: m.name,
      email: m.email,
      image: isAvatarSha(m.avatarSha256) ? avatarUrl(m.avatarSha256) : null,
      kind: m.kind,
    }))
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
  // Appended (calls on the SDK): company mail like every transactional send (system source: no body in the log).
  company: {
    isConfigured: async () => (await import('$lib/server/mail')).companyMail().isConfigured(),
    send: async (input) => (await import('$lib/server/mail')).companyMail().send({ ...input, source: 'system' }),
  },
}

/**
 * `ctx.time` (contracts/sdk/official/time.ts): the person's zone, else the anchor zone (as Memory's agenda).
 * Module ticks ask too (Calendar's background sync), outside any request: then it is read in a context
 * of its own, as that person.
 */
export const officialSdkTime: Sdk.ModuleTime = {
  zoneOf: async (personId) => {
    const { appDbAsyncLocal, withDbUser } = await import('$lib/server/db')
    const { getUserPreferredTimezone } = await import('$lib/server/memory/user-timezone')
    const read = () => getUserPreferredTimezone(personId)
    return appDbAsyncLocal.getStore() ? read() : withDbUser(personId, read)
  },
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

// ── wave 4a (appended): the company's own traces, and module decision kinds ─────────────
// The implementations are in ./box-traces.ts (like ./hub-services.ts); context.ts puts them on ctx.
export { officialBoxTraces, officialDecisions } from './box-traces'

export type _SdkConformanceTraces = [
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
        const [{ dbMemberStore }, { formerMemberNames }, { livePrivacy }] = await Promise.all([
          import('$lib/server/members/db-store'),
          import('$lib/server/members/former'),
          import('$lib/server/privacy'),
        ])
        const [members, former, privacy] = await Promise.all([dbMemberStore.listMembers(), formerMemberNames(), livePrivacy(null)])
        // Privacy mode: a hidden person reads "Hidden person", nobody falls back to their address.
        return new Map([...former, ...members.map((x): [string, string] => [x.id, privacy.displayName(x)])])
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
import type { AiTaskId } from '$lib/ai-usage/tasks'

/** `ctx.presence` (contracts/sdk/official/presence.ts): the process's tracker, the stored switches, the where parser. */
export const officialSdkPresence: Sdk.ModulePresence = {
  tracker: async () => (await import('$lib/server/presence')).presence(),
  shareWhere: async () => (await import('$lib/server/presence')).shareWhereStore(),
  parseWhere: (value) => parseWhereReport(value),
  // messages on the SDK (appended): the heartbeat's closure toasts ($lib/server/tasks/closures).
  closureToasts: async (viewerId, rawCursor) => {
    const [{ appSql, createScopedDrizzle }, { closureToastsSince, parseClosureCursor }] = await Promise.all([
      import('$lib/server/db'),
      import('$lib/server/tasks/closures'),
    ])
    let cursor
    try {
      cursor = parseClosureCursor(rawCursor)
    } catch (err) {
      const refused = new Error(err instanceof Error ? err.message : String(err))
      refused.name = 'ClosureCursorError' satisfies typeof Sdk.CLOSURE_CURSOR_ERROR
      throw refused
    }
    return closureToastsSince(createScopedDrizzle(appSql), viewerId, cursor)
  },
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
  // Appended (website on the SDK): the live intake's port and what it holds of a module's kind.
  report: async (_moduleId, reports) => (await import('$lib/server/brain/intake/port')).reportToBrain(reports),
  liveVersions: async (moduleId, sourceKind) => {
    const [{ brainIntakeDb }, { liveSourceVersions }] = await Promise.all([
      import('$lib/server/brain/intake/port'),
      import('$lib/server/brain/intake/store'),
    ])
    return liveSourceVersions(await brainIntakeDb(), moduleId, sourceKind)
  },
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
  Assert<Sdk.ModuleEmbedPayload extends EmbedPayload ? true : false>,
  Assert<Equal<Sdk.ModuleIslandProps, import('../../../contracts/official-module').IslandProps>>,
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
  // modules/drive/memory-reindex.ts: re-index a saved Memory document off the save's response (drive step 2)
  drive: ['drive_memory_reindex'],
}

export function moduleJobType(moduleId: string, jobType: string): import('$lib/server/db/schema').UserJobType {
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
    return enqueueUserJob({
      userId: job.userId,
      jobType,
      runAfter: job.runAfter,
      dedupeKey: job.dedupeKey,
      payload: job.payload,
      ...(job.maxAttempts !== undefined ? { maxAttempts: job.maxAttempts } : {}),
    })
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
    coworkerChatModels: async () => (await import('$lib/server/llm/company-ai-settings')).coworkerChatModels(),
    refuseCoworkerChatModel: async (model) => (await import('$lib/server/llm/company-ai-settings')).refuseCoworkerChatModel(model),
    // `openrouter`: the old name modules still pass for a company's own endpoint (never a call to OpenRouter).
    recommendedChat: (provider) => recommendedModel('chat', provider === 'openrouter' ? 'endpoint' : provider),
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
  learnedSkills: {
    list: async (coworkerId) => (await import('$lib/server/skills/learned')).liveLearnedSkills.list(coworkerId),
    add: async (coworkerId, text) => (await import('$lib/server/skills/learned')).liveLearnedSkills.add(coworkerId, text),
    improve: async (coworkerId, id, version, text) => (await import('$lib/server/skills/learned')).liveLearnedSkills.improve(coworkerId, id, version, text),
    adopt: async (procedures) => (await import('$lib/server/skills/learned')).liveLearnedSkills.adopt(procedures),
  },
}

// co-workers step 2: pure core helpers the agent-runtime service hands through (no database at import).
import { AssignedTaskError } from '$lib/server/memory/assigned-tasks/service'
import { appDbAsyncLocal, appReservedSqlAsyncLocal, requestScopeAsyncLocal } from '$lib/server/db/context'
import { billingUserAsyncLocal, tenantUserAsyncLocal } from '$lib/server/db/tenant-context'
import { facingErrorMessage } from '$lib/server/llm/eigen-inference-facing'
import { emptyReplySentence, findEmptyReplyError } from '$lib/server/llm/empty-reply'
import { chatModels, isPoolModel, ModelNotInPoolError, recommendedModel } from '$lib/server/llm/model-pool'
import { dueOccurrences, nextOccurrence, ReminderScheduleError, validateSchedule } from '$lib/server/memory/reminders/schedule'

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
  Assert<Same<import('../../../contracts/sdk/official/published/coworkers/ports').CoworkerTaskEvent, import('$lib/server/memory/assigned-tasks/service').CoworkerTaskEvent>>,
  Assert<Same<Parameters<Sdk.CoworkerModels['recommendedChat']>[0], import('$lib/server/llm/model-pool').PoolProvider | 'openrouter'>>,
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

// ── brand on the SDK (appended): the company logo, the box's brand fonts, shared pure helpers ───

/**
 * `ctx.companyLogo` (contracts/sdk/official/company.ts): the current company logo's bytes (Settings →
 * Company, its own blob namespace), as Brand › Material's export read it before (server/material.ts).
 * Background work asks too (Brand › Video finishes a film after its request ended): companyDb() is the
 * request's handle inside a request and the pool outside one, where getDb() throws.
 */
export const officialSdkCompanyLogo: Sdk.ModuleCompanyLogo = {
  current: async () => {
    const [{ companyDb }, { dbCompanyProfileStore }, { companyLogoBlobs }] = await Promise.all([
      import('$lib/server/db'),
      import('$lib/server/company/store'),
      import('$lib/server/company/logo'),
    ])
    return companyLogoFrom({ store: dbCompanyProfileStore(companyDb()), blobs: companyLogoBlobs() })
  },
}

/** The current company logo's bytes and type from the company's store and blobs; null when none is set. */
export async function companyLogoFrom(
  deps: Pick<import('$lib/server/company/service').CompanyDeps, 'store' | 'blobs'>,
): Promise<Sdk.CompanyLogo | null> {
  const { readCompanyLogo } = await import('$lib/server/company/service')
  const logo = (await deps.store.get())?.logo
  if (!logo) return null
  const read = await readCompanyLogo(logo.sha256, deps)
  if (!read) throw new Error(`company logo ${logo.sha256} is set but could not be read`)
  return read
}

/** `ctx.brandFonts` (contracts/sdk/official/brand-theme.ts): the box's own copies of a style's fonts, inlined. */
export const officialSdkBrandFonts: BrandThemeSdk.ModuleBrandFonts = {
  inlineFontFaceCss: async (families) => {
    const { brandFontCache, inlineBrandFontFaceCss } = await import('$lib/server/brand-theme/font-cache')
    return inlineBrandFontFaceCss(brandFontCache(), families)
  },
  linkedFontFaceCss: async (families) => {
    const { brandFontCache, brandFontFaceCss } = await import('$lib/server/brand-theme/font-cache')
    return brandFontFaceCss(brandFontCache(), families)
  },
}

export type _SdkConformanceBrand = [
  // The SDK's attachments are the gateway's, and the gateway takes a session pin.
  Assert<Equal<Sdk.ChatAttachment, import('$lib/server/llm/llm-client').ChatAttachment>>,
  Assert<Sdk.ChatMessageWithAttachments extends import('$lib/server/llm/llm-client').ChatMessage ? true : false>,
  Assert<Pick<Sdk.AttachmentChatInput, 'aiSessionId' | 'maxTokens'> extends Pick<Parameters<typeof import('$lib/server/llm/llm-client').llmChatCompletion>[0], 'aiSessionId' | 'maxTokens'> ? true : false>,
  // The logo the company service reads is what the SDK promises.
  Assert<NonNullable<Awaited<ReturnType<typeof import('$lib/server/company/service').readCompanyLogo>>> extends Sdk.CompanyLogo ? true : false>,
  // Drive's side files are what Drive's port provides (the core's port file re-exports the SDK's types).
  Assert<Equal<Sdk.DriveSideFilesPort, import('$lib/ports/drive').DriveSideFilesPort>>,
]

export type _SdkConformanceBrandTools = [
  // The kernel knows the refusal a person's own click needs, and the SDK's direct-human rule is the kernel's.
  Assert<Sdk.HumanToolErrorCode extends KernelErrorCode ? true : false>,
  Assert<ToolPrincipal extends Parameters<typeof Sdk.isDirectHuman>[0] ? true : false>,
  Assert<Equal<ReturnType<typeof Sdk.isDirectHuman>, ReturnType<typeof import('$lib/kernel/principals').isDirectHuman>>>,
]

export type _SdkConformanceBrandLlm = [
  // isLlmTimeout recognises the gateway's timeout by its name.
  Assert<import('$lib/server/llm/errors').LlmTimeoutError extends { name: string; timeoutMs: number } ? true : false>,
]

// ── website on the SDK (appended): ctx.server, ctx.github.app, ctx.companySite,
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
  Assert<Equal<Sdk.EeSourceFile, import('$lib/server/ee/client').SourceFile>>,
  // coreApi 1.1: commit to an app's repo.
  Assert<Equal<Sdk.EeSourceGrep, import('$lib/server/ee/client').SourceGrep>>,
  Assert<Equal<Sdk.EeGitPerson, import('$lib/server/ee/client').GitPerson>>,
  Assert<Equal<Sdk.EeSourceWriteCheck, import('$lib/server/ee/client').SourceWriteCheck>>,
  Assert<Equal<typeof Sdk.SOURCE_PROBLEM, typeof import('$lib/server/ee/client').SOURCE_PROBLEM>>,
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
  // Founding and the public look.
  Assert<Equal<Sdk.FoundingAnswers, import('$lib/server/onboarding/founding').FoundingInterviewAnswers>>,
  Assert<Equal<Sdk.FoundingResult, import('$lib/server/onboarding/founding').FoundingRecordResult>>,
  Assert<Equal<Sdk.CompanyVisualTokens, import('$lib/server/brand-theme/active-visual-set').ActiveVisualTokens>>,
  // The audit trail.
  Assert<import('$lib/kernel/events').KernelEvent extends Sdk.AuditTrailEvent ? true : false>,
  // The SDK's principal rules are the kernel's.
  Assert<ReturnType<typeof Sdk.principalRef> extends ReturnType<typeof import('$lib/kernel/principals').principalRef> ? true : false>,
]

// ── messages on the SDK (appended): embeddings ────────────────────────────────────────────────

/** `ctx.embeddings` (contracts/sdk/official/llm.ts): the gateway's embedding model, cost-tracked per person and task. */
export const officialSdkEmbeddings: Sdk.ModuleEmbeddings = {
  embed: async (userId, inputs, task) =>
    (await import('$lib/server/llm/embedding')).createThoughtEmbeddings(userId, inputs, task as AiTaskId),
}

export type _SdkConformanceMessages = [
  // The published port types are the ones the core's ports re-export (one source), and the member kinds match.
  Assert<Same<Sdk.DirectoryMember['kind'], NonNullable<import('$lib/ports/messages').Person['kind']>>>,
  // The SDK's brain-provenance rule is the kernel's.
  Assert<Same<Sdk.ToolPrincipal['via'], import('$lib/kernel/types').ToolPrincipal['via']>>,
  // The heartbeat's closure toasts are the core's.
  Assert<Same<Sdk.ClosureCursor, import('$lib/server/tasks/closures').ClosureCursor>>,
  Assert<Same<Sdk.ClosureToast, import('$lib/server/tasks/closures').ClosureToast>>,
]

// ── calls on the SDK (appended) ──────────────────────────────────────────────────────────────────
/** `ctx.notificationSettings` (contracts/sdk/official/push.ts): a person's notification switches. */
export const officialSdkNotificationSettings: Sdk.ModuleNotificationSettings = {
  callWaitingAlertsEnabled: async (personId) =>
    (await import('$lib/server/settings/notification-settings')).loadCallWaitingAlertsEnabled(personId),
}

/** `ctx.brainAnswers` (contracts/sdk/official/brain-intake.ts): the asker's Memory answer (composeAnswer), as text. */
export const officialSdkBrainAnswers: Sdk.ModuleBrainAnswers = {
  memoryAnswer: async (personId, question) => {
    const { composeAnswer, formatComposedAnswerForUser } = await import('$lib/server/qa/compose-answer')
    return formatComposedAnswerForUser((await composeAnswer({ userId: personId, question })).answer)
  },
}

export type _SdkConformanceCalls = [
  // The push payloads a module sends are what the core's push accepts (closing one: ctx.push.clear).
  Assert<Sdk.PushPayload extends import('$lib/server/push/send').PushNotificationPayload ? true : false>,
  // A module's company mail is the core's send input (plus the system source the host adds).
  Assert<(Sdk.CompanyMailInput & { source: 'system' }) extends Parameters<import('$lib/server/mail/company-mail').CompanyMail['send']>[0] ? true : false>,
  // Calls' published port types are what the core's consumers read ($lib/ports/calls re-exports them).
  Assert<Same<import('../../../contracts/sdk/official/published/calls/ports').CallsScheduler, import('$lib/ports/calls').CallsScheduler>>,
  // The empty-reply error the core throws is the SDK's (one class; the core re-exports it).
  Assert<Same<Sdk.EmptyReplyCause, import('$lib/server/llm/empty-reply').EmptyReplyCause>>,
]

// ── co-workers on the SDK, step 2 (appended)
export type _SdkConformanceCoworkersAvatar = [
  Assert<Same<typeof Sdk.AVATAR_ROUTE, typeof import('$lib/profile/profile').AVATAR_ROUTE>>,
  Assert<Same<typeof Sdk.avatarUrl, typeof import('$lib/profile/profile').avatarUrl>>,
]
// ── drive step 2 (appended): the blob store (ctx.blobs) and the core's document readers (ctx.documents) ──
// (Imports of this block sit here, appended; ES imports are hoisted. Stores are built on first use.)
import * as CoreBlobStorage from '$lib/server/drive-files/storage'
import * as CoreStorageConfig from '$lib/server/drive-files/storage-config'
import * as CoreLiveStorage from '$lib/server/drive-files/live-storage'
import * as CoreViewToken from '$lib/server/drive-files/view-token'
import * as CoreOfficeKinds from '$lib/office/kinds'
import * as CoreDriveView from '$lib/server/drive-view'

/**
 * `ctx.blobs` (contracts/sdk/official/blobs.ts): Drive's store (disk or the company's bucket), side
 * areas, the startup sealing pass, Settings → Drive storage and the sandboxed-view tokens. The key,
 * the master key and the S3 secret never leave the core. The live stores are built per call from the
 * process env, as Drive did itself before (liveDriveBlobStore keeps its own cache).
 */
export const officialSdkBlobs: Sdk.ModuleBlobs = {
  storageDir: () => CoreBlobStorage.resolveDriveStorageDir(process.env),
  driveStore: () => CoreLiveStorage.liveDriveBlobStore(process.env),
  areaStore: (area) => CoreLiveStorage.liveAreaBlobStore(area, process.env),
  diskAreaStore: (area) => CoreLiveStorage.fixedAreaBlobStore(area, process.env),
  sealPlainBlobs: (dir) => CoreBlobStorage.sealPlainBlobs(dir, CoreBlobStorage.driveBlobKey(process.env)),
  storageAdmin: () => CoreLiveStorage.liveDriveStorageAdmin(process.env),
  viewTokens: {
    ttlMs: CoreViewToken.VIEW_TOKEN_TTL_MS,
    mint: (scope, now) => CoreViewToken.mintViewToken(CoreViewToken.driveViewSecret(), scope, now),
    read: (token, now) => CoreViewToken.readViewToken(CoreViewToken.driveViewSecret(), token, now),
    url: (scope, now) => CoreDriveView.driveViewUrl(scope, now),
    headers: (origin, token) => CoreDriveView.driveViewHeaders(origin, token),
  },
}

/** `ctx.documents` (contracts/sdk/official/documents.ts): the core's readers, loaded when first used. */
export const officialSdkDocuments: Sdk.ModuleDocuments = {
  extractText: async (kind, bytes) => (await import('../../../contracts/sdk/official/office/text')).extractOfficeText(kind, bytes),
  pdfPageImages: async (bytes) => (await import('../../../contracts/sdk/official/office/pdf/page-images')).pdfPageImages(bytes),
}

export type _SdkConformanceDriveStep2 = [
  // The SDK's store shapes are the core's (the core re-exports them; this pins it stays so).
  Assert<Same<Sdk.StagingBlobStore, CoreBlobStorage.StagingBlobStore>>,
  Assert<Same<Sdk.StagedBlob, CoreBlobStorage.StagedBlob>>,
  Assert<Same<Sdk.S3Settings, CoreStorageConfig.S3Settings>>,
  Assert<Same<Sdk.DriveStorageView, CoreStorageConfig.DriveStorageView>>,
  Assert<Same<Sdk.ViewScope, CoreViewToken.ViewScope>>,
  // The live admin is what the SDK describes.
  Assert<ReturnType<typeof CoreLiveStorage.liveDriveStorageAdmin> extends Sdk.DriveStorageAdmin ? true : false>,
  // The readers' signatures are the core's.
  Assert<Same<Sdk.OfficeKind, CoreOfficeKinds.OfficeKind>>,
  Assert<Same<Parameters<Sdk.ModuleDocuments['extractText']>, Parameters<typeof import('../../../contracts/sdk/official/office/text').extractOfficeText>>>,
  Assert<Same<Awaited<ReturnType<Sdk.ModuleDocuments['pdfPageImages']>>, Awaited<ReturnType<typeof import('../../../contracts/sdk/official/office/pdf/page-images').pdfPageImages>>>>,
  Assert<Same<ReturnType<Sdk.ModuleViewTokens['read']>, ReturnType<typeof CoreViewToken.readViewToken>>>,
]

// ── drive step 4 (drive on the SDK, appended): decision labels, vision, app previews (embeddings: messages', above),
// access listings. Each is imported when first called (no database at module load).
import type * as CoreVision from '$lib/server/llm/vision'
import type * as CoreEeClient from '$lib/server/ee/client'

/** `ctx.decisionLabels` (contracts/sdk/official/decisions.ts): labels on logged decisions (a batch with decision ids is `pickEach`). */
export const officialSdkDecisionLabels: Sdk.ModuleDecisionLabels = {
  label: async (userId, decisionId, choice) => {
    const { liveDecisionsPort } = await import('$lib/server/decisions/live')
    await liveDecisionsPort.label(userId, decisionId, choice)
  },
}

/** `ctx.vision` (contracts/sdk/official/llm.ts): the core's llmLookAt (a vision model of the pool, through the gateway). */
export const officialSdkVision: Sdk.ModuleVision = {
  lookAt: async (input) =>
    (await import('$lib/server/llm/vision')).llmLookAt(input as Parameters<typeof CoreVision.llmLookAt>[0]),
}

/**
 * `ctx.previews` (contracts/sdk/official/hosting.ts): ee's app previews over the box's control socket
 * (made at the first call); `failureOf` classifies the ee client's own error classes. A spec gives a fake.
 */
export function officialSdkPreviews(ee?: Pick<CoreEeClient.EeClient, 'startPreview' | 'previews' | 'preview' | 'previewSeen' | 'stopPreview'>): Sdk.ModulePreviews {
  let made = ee ?? null
  const client = () => (made ??= new EeClient())
  return {
    startPreview: (i) => client().startPreview(i),
    previews: () => client().previews(),
    preview: (id) => client().preview(id),
    previewSeen: (id) => client().previewSeen(id),
    stopPreview: (id, i) => client().stopPreview(id, i),
    failureOf: (err) => {
      if (err instanceof SubstrateUnavailableError) return { kind: 'unavailable' }
      if (err instanceof PreviewBusyError) return { kind: 'busy', running: err.running }
      if (err instanceof SubstrateError) return { kind: 'server', status: err.status, message: err.message }
      return null
    },
  }
}
import { PreviewBusyError } from '$lib/server/ee/client'

/** `ctx.accessResources` (contracts/sdk/official/access.ts): the contract's listings, the store's replace and its audit. */
export const officialSdkAccessResources: Sdk.ModuleAccessResources = {
  effectiveLevels: async (userId, refs) => (await import('$lib/server/access')).access.effectiveLevels(userId, refs),
  grantedResources: async (userId, types) => (await import('$lib/server/access')).access.grantedResources(userId, types),
  participantOnlyFolders: async (ids) => (await import('$lib/server/access')).access.participantOnlyFolders(ids),
  replaceGrants: async (type, id, grants, grantedBy) =>
    (await import('$lib/server/access/db-store')).dbAccessStore.replaceGrants(type, id, grants, grantedBy),
  audit: async (event) => (await import('$lib/server/access')).kernelAudit(event),
}

export type _SdkConformanceDriveStep4 = [
  Assert<Equal<Sdk.PreviewView, CoreEeClient.PreviewView>>,
  Assert<Equal<typeof Sdk.PREVIEW_BUSY, typeof CoreEeClient.PREVIEW_BUSY>>,
  Assert<Equal<Sdk.ChatAttachment, import('$lib/server/llm/llm-client').ChatAttachment>>,
  Assert<Equal<Sdk.ImageMime, CoreVision.ImageMime>>,
  Assert<Equal<Awaited<ReturnType<Sdk.ModuleVision['lookAt']>>, Awaited<ReturnType<typeof CoreVision.llmLookAt>>>>,
  Assert<Equal<Sdk.MemberRole, import('$lib/server/auth/roles').MemberRole>>,
]

/** `ctx.memoryDocuments` (contracts/sdk/official/documents.ts): Memory's text-files service, loaded when first used. */
export const officialSdkMemoryDocuments: Sdk.ModuleMemoryDocuments = {
  isMemoryDocument: async (fileId, ownerId) => (await import('$lib/server/text-files/service')).isMemoryDocument(fileId, ownerId),
  reindexMemoryDocument: async (fileId, ownerId) => (await import('$lib/server/text-files/service')).reindexMemoryDocument(fileId, ownerId),
}

/**
 * `ctx.privacy` (contracts/sdk/official/directory.ts, phase-privacy-mode.md P5): the core's privacy rule
 * for one viewer, read fresh ($lib/server/privacy). Modules apply it where they show people to people.
 */
export const officialSdkPrivacy: Sdk.ModulePrivacy = {
  forViewer: async (viewerId) => (await import('$lib/server/privacy')).livePrivacy(viewerId),
}

export type _SdkConformancePrivacy = [
  Assert<import('$lib/server/privacy/rule').PrivacyView extends Sdk.ModulePrivacyView ? true : false>,
]

/**
 * `ctx.accountNames` (contracts/sdk/official/directory.ts): the core's accountOf (members and live co-workers).
 * Not masked by privacy mode: Drive writes this name into what it stores (a sheet entry's author), so the
 * module masks at display time with `privacyOf(ctx)`.
 */
export const officialSdkAccountNames: Sdk.ModuleAccountNames = {
  nameOf: async (id) => (await (await import('$lib/server/members/account-of')).accountOf(id))?.name ?? null,
}

/**
 * `ctx.companyHandle` (contracts/sdk/official/data.ts, legacy tables): the request's scoped handle
 * (the connection a request reserved, drizzle's `$client`) when there is one, else the pool.
 */
export const officialSdkCompanyHandle: Sdk.ModuleCompanyHandle = {
  current: async () => {
    const { appDbAsyncLocal, appSql } = await import('$lib/server/db')
    const scoped = appDbAsyncLocal.getStore() as { $client?: postgres.Sql } | undefined
    return scoped?.$client ?? appSql
  },
}

// The module-facing locals (the SDK's ModuleLocals, what a module repo types `locals` as) are a
// view of the core's App.Locals: the core's user and locals stay assignable to the SDK's.
// templates/module-repo/app.d.ts declares App.Error.agent as the SDK's PageAgentReport and App.Locals as ModuleLocals for module
// repos; the core's App.Error must take exactly what a module sends.
export type _SdkConformanceAppError = [
  Assert<import('../../../contracts/sdk/official/pages').PageAgentReport extends NonNullable<App.Error['agent']> ? true : false>,
]
export type _SdkConformanceLocals = [
  Assert<App.Locals extends import('../../../contracts/sdk/official/ui/types').ModuleLocals ? true : false>,
  Assert<NonNullable<App.Locals['user']> extends import('../../../contracts/sdk/official/ui/types').ModuleUser ? true : false>,
]

// ── CRM groundwork (appended): ctx.interactions ──────────────────────────────────────────────────

/**
 * `ctx.interactions` (contracts/sdk/official/interactions.ts): the core's interaction ledger
 * ($lib/server/interactions/live), imported when first called; a module's backfill joins
 * interactions.backfill through the core's registry (like brain backfills).
 */
export const officialSdkInteractions: Sdk.HostInteractions = {
  report: async (moduleId, reports, options) => (await import('$lib/server/interactions/live')).liveInteractions().report(moduleId, reports, options),
  withdraw: async (moduleId, sourceIds) => (await import('$lib/server/interactions/live')).liveInteractions().withdraw(moduleId, sourceIds),
  provideBackfill: (moduleId, backfill) => provideInteractionsBackfill(moduleId, backfill),
  list: async (query) => (await import('$lib/server/interactions/live')).liveInteractions().list(query),
  summary: async (addresses, now) => (await import('$lib/server/interactions/live')).liveInteractions().summary(addresses, now),
  isOptedOut: async (memberUserId) => (await import('$lib/server/interactions/live')).liveInteractions().isOptedOut(memberUserId),
  // CRM (coreApi 1.6.0): one aggregate per key (a record's addresses and/or domains); no privacy here, as `summary`.
  summaryOf: async (keys, now) => (await import('$lib/server/interactions/live')).liveInteractions().summaryOf(keys, now),
}
// The registry is pure (no database): imported here, after the block (ES imports are hoisted).
import { provideInteractionsBackfill } from '$lib/server/interactions/backfill'
// ── CRM groundwork (appended): entity identifiers (plan/phase-crm.md C0) ──────────────────────────
/**
 * `ctx.brainEntities` (contracts/sdk/official/brain-intake.ts): the entity a domain or address keys,
 * read as the reader (their DB session, so the brain's member RLS holds; mentions through their access
 * keys), and keying an entity on the admin handle (the graph's writer), recorded as `module:<id>`.
 */
export const officialSdkBrainEntities: Sdk.HostBrainEntities = {
  entityByIdentifier: async (readerId, kind, value) => {
    const [{ withDbUser }, { entityByIdentifier }] = await Promise.all([
      import('$lib/server/db'),
      import('$lib/server/brain/graph/read'),
    ])
    return withDbUser(readerId, (db) => entityByIdentifier(db, { userId: readerId }, kind, value))
  },
  attachIdentifier: async (moduleId, entityId, kind, value, opts) => {
    const [{ brainIntakeDb }, { attachIdentifier }] = await Promise.all([
      import('$lib/server/brain/intake/port'),
      import('$lib/server/brain/graph/identifiers'),
    ])
    return attachIdentifier(await brainIntakeDb(), entityId, kind, value, { source: `module:${moduleId}`, addedBy: opts.by })
  },
  // CRM (coreApi 1.6.0): find or create by identifiers, on the brain's creation path ($lib/server/brain/graph/ensure.ts).
  ensure: async (moduleId, input, opts) => (await import('$lib/server/brain/graph/live')).liveEnsureEntity(moduleId, input, opts.by),
}

export type _SdkConformanceEntityIdentifiers = [
  // The identifier kinds and the intake's hints are the core's (one source).
  Assert<Same<Sdk.BrainIdentifierKind, import('$lib/server/brain/graph/kinds').BrainIdentifierKind>>,
  Assert<Same<NonNullable<Sdk.BrainEntityHints['addresses']>, NonNullable<import('$lib/server/brain/intake/types').BrainEntityHints['addresses']>>>,
]

// ── CRM groundwork (appended, plan/phase-crm.md C0): event subscriptions of official modules ────
// The host delivers exactly the envelope the SDK describes, calls a handler with the SDK's
// RegistryCall as its third argument, and the module's own principal is a kernel principal.
export type _SdkConformanceSubscriptions = [
  Assert<Same<Sdk.ModuleDeliveredEvent, import('./subscriptions').OfficialDeliveredEvent>>,
  Assert<Same<Parameters<Sdk.ModuleEventHandler>[0], Parameters<import('./subscriptions').OfficialEventHandler>[0]>>,
  Assert<Same<Parameters<Sdk.ModuleEventHandler>[2], Parameters<import('./subscriptions').OfficialEventHandler>[2]>>,
  Assert<ReturnType<typeof Sdk.moduleServicePrincipal> extends ToolPrincipal ? true : false>,
]

// ── CRM groundwork (appended): what the company's hosting plan includes ───────────────────────────

/**
 * `ctx.plan` (contracts/sdk/official/company.ts): the core's plan gate (src/lib/server/plan). No plan
 * (self-hosted, comped) includes everything; a refusal is the gate's own `plan_limit` KernelError.
 */
export const officialSdkPlan: Sdk.ModulePlan = {
  includes: async (feature) => (await import('$lib/server/plan')).planGate.includes(feature),
  assertIncluded: async (feature) => {
    const { planGate } = await import('$lib/server/plan')
    const assert = { coworkers: planGate.assertCoworkers, backups: planGate.assertBackups, crm: planGate.assertCrm, seo: planGate.assertSeo, ledger: planGate.assertLedger }[feature]
    await assert()
  },
}

export type _SdkConformancePlan = [
  // Every SDK plan feature is one of the core's yes/no limits, and each one is in planUsage.
  Assert<Equal<Sdk.PlanFeature, { [K in keyof import('$lib/plan/plan').PlanLimits]: import('$lib/plan/plan').PlanLimits[K] extends boolean ? K : never }[keyof import('$lib/plan/plan').PlanLimits]>>,
  Assert<Sdk.PlanFeature extends keyof import('$lib/plan/plan').PlanUsage ? true : false>,
]

// support on the SDK (coreApi 1.2.0): a kind whose choices are offered per call is the core's `offer` kind.
export type _SdkConformanceSupportOffered = [
  Assert<Omit<Sdk.DecisionKindSpecOffered<{ a: string }>, 'task'> extends Omit<import('$lib/server/decisions/kind').DecisionKindDef<{ a: string }, string>, 'task'> ? true : false>,
]

// ── calls on the SDK (appended, coreApi 1.7.0): bell notices from a module (wish 82d4a652) ────────
/** `ctx.notifications` (contracts/sdk/official/notifications.ts): an item in a person's bell, stored by the core (0288). */
export const officialSdkNotifications: Sdk.HostNotifications = {
  notify: async (moduleId, personId, notice) =>
    (await import('$lib/server/notifications/module-notices-live')).liveNotifyFromModule(moduleId, personId, notice),
}

// ── CRM C5 (appended, coreApi 1.10.0): ctx.emailAudience ─────────────────────────────────────────
/**
 * `ctx.emailAudience` (contracts/sdk/official/email-audience.ts): Email's contact lists and their
 * people, read-only ($lib/core-modules/email/platform/audience-read), imported when first called;
 * the CRM pulls it on its background tick.
 */
export const officialSdkEmailAudience: Sdk.ModuleEmailAudience = {
  lists: async () => (await import('$lib/core-modules/email/platform/audience-read')).liveEmailAudience().lists(),
  changedSince: async (listIds, cursor, limit) =>
    (await import('$lib/core-modules/email/platform/audience-read')).liveEmailAudience().changedSince(listIds, cursor, limit),
}

// ── support channels (appended, coreApi 1.11.0): ctx.aiReadiness ─────────────────────────────────
/**
 * `ctx.aiReadiness` (contracts/sdk/official/ai-readiness.ts): whether the company's AI slots resolve,
 * by the same resolution a model call runs ($lib/server/llm/ai-readiness), without a model call.
 */
export const officialSdkAiReadiness: Sdk.ModuleAiReadiness = {
  check: async (slots) => (await import('$lib/server/llm/ai-readiness')).aiReadiness(slots),
}

export type _SdkConformanceAiReadiness = [
  // The SDK's slots are exactly the core's model slots.
  Assert<Equal<Sdk.AiSlot, import('$lib/server/llm/model-pool').ModelSlot>>,
]

// ── GoBD archive (appended, coreApi 1.15.0): ctx.archive ─────────────────────────────────────────
/**
 * `ctx.archive` (contracts/sdk/official/archive.ts): the core's archive ($lib/server/archive), imported
 * when first called. A module archives as itself (source module + ref, evidence module, actor kind
 * 'service' with the module's name) and reads back only what it archived. No delete, no update.
 */
export function officialSdkArchive(kernel: Pick<OfficialToolContext, 'modules'>): Sdk.HostArchive {
  const live = () => import('$lib/server/archive/live')
  const service = () => import('$lib/server/archive/service')
  const actorOf = (moduleId: string) => {
    const manifest = kernel.modules.get(moduleId)
    if (!manifest) throw new Error(`module ${moduleId} is not registered: it cannot archive`)
    return { id: moduleId, kind: 'service' as const, name: manifest.name }
  }
  const mine = (moduleId: string, d: { source: { kind: string; moduleId?: string } }) => d.source.kind === 'module' && d.source.moduleId === moduleId
  const view = (
    d: import('$lib/server/archive/service').ArchiveDocument,
    metadata: import('$lib/server/archive/types').ArchiveMetadata,
  ): Sdk.ModuleArchivedDocument => ({
    id: d.id,
    number: d.number,
    originalSha256: d.originalSha256,
    filename: d.filename,
    mime: d.mime,
    size: d.size,
    ref: d.source.kind === 'module' ? d.source.ref : '',
    retentionClass: d.retentionClass,
    receivedAt: d.receivedAt,
    documentDate: d.documentDate,
    retainUntil: d.retainUntil,
    status: d.status,
    voidReason: d.voidReason,
    metadata,
    createdAt: d.createdAt,
  })
  const getMine = async (moduleId: string, id: string) => {
    const [{ liveArchiveDeps }, { archiveGet }, { ArchiveError }] = await Promise.all([live(), service(), import('$lib/server/archive/types')])
    try {
      const d = await archiveGet(liveArchiveDeps(), id)
      return mine(moduleId, d.document) ? d : null
    } catch (err) {
      if (err instanceof ArchiveError && err.code === 'not_found') return null
      throw err
    }
  }
  return {
    put: async (moduleId, input) => {
      const actor = actorOf(moduleId)
      const { planGate } = await import('$lib/server/plan')
      await planGate.assertLedger()
      const [{ liveArchiveDeps }, { archivePut }] = await Promise.all([live(), service()])
      return archivePut(liveArchiveDeps(), actor, {
        bytes: input.bytes,
        filename: input.filename,
        mime: input.mime,
        source: { kind: 'module', moduleId, ref: input.ref },
        retentionClass: input.retentionClass,
        evidence: { by: 'module', moduleId },
        metadata: input.metadata,
      })
    },
    get: async (moduleId, id) => {
      const d = await getMine(moduleId, id)
      return d ? view(d.document, d.metadata) : null
    },
    find: async (moduleId, query) => {
      const limit = query.limit ?? 50
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error(`module ${moduleId}: archive find limit must be an integer from 1 to 100`)
      const [{ liveArchiveDeps }, { archiveList, archiveGet }] = await Promise.all([live(), service()])
      const deps = liveArchiveDeps()
      const page = await archiveList(deps, {
        limit,
        createdBy: moduleId,
        cursor: query.cursor ?? null,
        ...(query.q !== undefined ? { q: query.q } : {}),
        ...(query.year !== undefined ? { year: query.year } : {}),
        ...(query.docType !== undefined ? { docType: query.docType } : {}),
      })
      const items: Sdk.ModuleArchivedDocument[] = []
      for (const it of page.items.filter((d) => mine(moduleId, d))) items.push(view(it, (await archiveGet(deps, it.id)).metadata))
      return { items, nextCursor: page.nextCursor }
    },
    link: async (moduleId, id, toRef, relation) => {
      const actor = actorOf(moduleId)
      if (!(await getMine(moduleId, id))) throw new Error(`module ${moduleId}: archived document ${id} not found (a module links only what it archived)`)
      const [{ liveArchiveDeps }, { archiveLink }] = await Promise.all([live(), service()])
      return archiveLink(liveArchiveDeps(), actor, id, toRef, relation)
    },
  }
}

export type _SdkConformanceArchive = [
  // The SDK's archive shapes are the core's (one source of the law's classes, doc types and metadata).
  Assert<Equal<Sdk.ArchiveRetentionClass, import('$lib/server/archive/types').ArchivedClass>>,
  Assert<Equal<Sdk.ArchiveDocType, import('$lib/server/archive/types').DocType>>,
  Assert<Sdk.ArchiveDocumentMetadata extends import('$lib/server/archive/types').ArchiveMetadata ? true : false>,
  Assert<import('$lib/server/archive/types').ArchiveMetadata extends Sdk.ArchiveDocumentMetadata ? true : false>,
]

// ── business ledger (appended, coreApi 1.21.0): ctx.books ────────────────────────────────────────
/**
 * `ctx.books` (contracts/sdk/official/books.ts): the sealed archive and the tamper-proof ledger as a
 * bookkeeping module uses them ($lib/server/books/service.ts names those modules), imported when first
 * called. Every write is the person's; repeating one changes nothing.
 */
const liveBooks = async (): Promise<Sdk.HostBooks> => {
  const [{ hostBooks }, { liveArchiveDeps, liveArchivePort }] = await Promise.all([import('$lib/server/books/service'), import('$lib/server/archive/live')])
  return hostBooks({ archive: liveArchiveDeps, member: (id) => liveArchivePort.member(id) })
}
export const officialSdkBooks: Sdk.HostBooks = {
  person: async (moduleId, userId) => (await liveBooks()).person(moduleId, userId),
  append: async (moduleId, entry) => (await liveBooks()).append(moduleId, entry),
  put: async (moduleId, actor, input) => (await liveBooks()).put(moduleId, actor, input),
  amend: async (moduleId, actor, documentId, metadata, reason) => (await liveBooks()).amend(moduleId, actor, documentId, metadata, reason),
  void: async (moduleId, actor, documentId, reason) => (await liveBooks()).void(moduleId, actor, documentId, reason),
  read: async (moduleId, documentId) => (await liveBooks()).read(moduleId, documentId),
}

export type _SdkConformanceBooks = [
  // Every ledger the SDK names is one of the core's.
  Assert<Sdk.BooksLedger extends import('$lib/server/ledger/types').LedgerName ? true : false>,
]

// ── live pages (appended, coreApi 1.25.0): ctx.live ──────────────────────────────────────────────
/** `ctx.live` (contracts/sdk/official/live.ts): what a module shows changed; its open pages read it again. */
export const officialSdkLive: Sdk.HostLive = {
  changed: async (moduleId) => (await import('$lib/server/live/announce')).moduleChanged(moduleId),
}
