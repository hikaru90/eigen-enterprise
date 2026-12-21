import { CachedActivationStore } from '$lib/kernel/activation-cache'
import {
  ModeAwareApprovalPolicy,
  type ApprovalModeStore,
  type ApprovalStore,
} from '$lib/kernel/approvals'
import {
  DbActivationStore,
  DbApprovalModeStore,
  DbApprovalStore,
  DbEventSink,
  DbPrincipalStore,
  notifyActivationChange,
  type DbHandle,
} from '$lib/kernel/db-stores'
import { KernelError } from '$lib/kernel/errors'
import type { EventSink } from '$lib/kernel/events'
import { CHAT_GATEWAY_MODULE_ID, type Brain } from '$lib/kernel/gateway'
import { ModuleRegistry, type ActivationStore } from '$lib/kernel/modules'
import type { PrincipalStore } from '$lib/kernel/principals'
import { KernelRegistry, type PrincipalScope } from '$lib/kernel/registry'
import { type VcsCommitter, vcsCommitterFromEnv } from '$lib/kernel/vcs'
import { registerModuleTools, type WiredKernel } from '$lib/kernel/wiring'
import { portAccess, providePort } from '$lib/module-host/ports'
import type { ChatGatewayOwnerMessenger } from '$lib/ports/chat-gateway'
import type { EmailMailDomains } from '$lib/ports/email'
import type { ReposConnectedPort } from '../contracts/sdk/official/ports'
import { personalMailPort } from '$lib/server/calendar/mail-port'
import type { AppDatabase } from '$lib/server/db/context'
import { livePrincipalScope } from '$lib/server/kernel/principal-scope'
import { coworkerAtWork } from '$lib/server/presence/coworker-where'
import { createFollowUpTools } from '../src/lib/core-modules/assistant/follow-up-tools'
import { ASSISTANT_MODULE_ID, assistantManifest } from '../src/lib/core-modules/assistant/manifest'
import { createAssistantTools } from '../src/lib/core-modules/assistant/tools'
import { DbAllowlistStore } from '../src/lib/core-modules/chat-gateway/db-stores'
import { createChatGateway, type ChatGatewayBoot } from '../src/lib/core-modules/chat-gateway/index'
import { telegramClientFromEnv } from '../src/lib/core-modules/chat-gateway/telegram'
import { liveCompanyModules } from '../src/lib/core-modules/company-modules/live'
import { COMPANY_MODULES_MODULE_ID, companyModulesManifest } from '../src/lib/core-modules/company-modules/manifest'
import { COMPANY_MODULES_GATED_TOOLS, createCompanyModulesTools } from '../src/lib/core-modules/company-modules/tools'
import { EMAIL_INBOX_WRITE_TOOLS } from '../src/lib/core-modules/email/inbox/tool-names'
import { createInboxTools } from '../src/lib/core-modules/email/inbox/tools'
import { EMAIL_MODULE_ID, emailManifest } from '../src/lib/core-modules/email/manifest'
import { createOwleryTools } from '../src/lib/core-modules/email/owlery/tools'
import { EMAIL_PLATFORM_WRITE_TOOLS } from '../src/lib/core-modules/email/platform/tool-names'
import { createEmailPlatformTools } from '../src/lib/core-modules/email/platform/tools'
import { createEmailTools } from '../src/lib/core-modules/email/tools'
import { MEMBERS_MODULE_ID, membersManifest } from '../src/lib/core-modules/members/manifest'
import { createMembersTools } from '../src/lib/core-modules/members/tools'
import { createInteractionsTools } from '../src/lib/core-modules/members/interactions-tools'
import { MEMORY_MODULE_ID, memoryManifest } from '../src/lib/core-modules/memory/manifest'
import { createMemoryTools } from '../src/lib/core-modules/memory/tools'
import { createAllowlistAdminTools } from '../src/lib/core-modules/orchestrator/allowlist-tools'
import { orchestratorManifest } from '../src/lib/core-modules/orchestrator/manifest'
import { createRepoEngine } from '../src/lib/core-modules/orchestrator/repo/index'
import { createRepoTools, type RepoEngine } from '../src/lib/core-modules/orchestrator/repo/tools'
import { provideConnectedReposPort } from '../src/lib/core-modules/orchestrator/repos-context'
import { createRoadmapTools } from '../src/lib/core-modules/orchestrator/roadmap/tools'
import { createWebTools } from '../src/lib/core-modules/orchestrator/web/tools'

export { registerModuleTools, type WiredKernel } from '$lib/kernel/wiring'
export { providePublishPort, startCompanyModules } from '../src/lib/core-modules/company-modules/live'
export type { ChatGatewayBoot } from '../src/lib/core-modules/chat-gateway/index'

/** The traces module's id (hikaru90/ee-mod-traces, an official module pinned in modules.lock.json: never imported here). */
const TRACES_MODULE_ID = 'traces'
/** The Make a wish module's id (hikaru90/ee-mod-contribute, an official module pinned in modules.lock.json: never imported here). */
const CONTRIBUTE_MODULE_ID = 'contribute'
const DOMAINS_MODULE_ID = 'domains'
/** The Calls module's id (hikaru90/ee-mod-calls, an official module pinned in modules.lock.json: never imported here). */
const CALLS_MODULE_ID = 'calls'
/** The AI co-workers module's id (hikaru90/ee-mod-coworkers, an official module pinned in modules.lock.json: never imported here). */
const COWORKERS_MODULE_ID = 'coworkers'

/**
 * The static module surface of this eigenEnterprise instance
 * (plan/phase-platform.md step 1): website = site + hosting + GitHub;
 * email = Owlery + transactional send; orchestrator = the agent's internal
 * repo / roadmap tools (no owner-facing card). Tool names are
 * unchanged: merged modules own several tool namespaces.
 *
 * Every official module below comes from its own repo's signed release (hikaru90/ee-mod-<id>, pinned
 * in modules.lock.json, plan/phase-module-repos.md): the loader registers its verified bundle at boot.
 */
export const moduleManifests = [
  memoryManifest,
  emailManifest,
  // Website (site, hosting, GitHub, apps) is an official module (hikaru90/ee-mod-website, plan/phase-module-releases.md §10):
  // registered from its bundle, self-seeded and approval-gated by its manifest.
  // Brand is an official module (hikaru90/ee-mod-brand, plan/phase-module-releases.md §10): registered from
  // its bundle, self-seeded by its manifest (`system`); the core reads the active visual set itself
  // ($lib/server/brand-theme) to re-skin the app.
  orchestratorManifest,
  membersManifest,
  // AI co-workers and the org chart (plan/phase-ai-coworkers.md) are an official module (modules/coworkers,
  // plan/phase-module-releases.md §10): registered from its bundle; its approval gate is its manifest's approvalGated.
  // Make a wish (hikaru90/ee-mod-contribute) is an official module (plan/phase-module-releases.md §10):
  // registered from its bundle; its approval gate is its manifest's approvalGated.
  // Traces (the company's own trace view, never sent anywhere; hubs-to-cloud D1) is an official module
  // (hikaru90/ee-mod-traces, plan/phase-module-releases.md §10): registered from its bundle, self-seeded from its manifest.
  // Calls (plan/video-calls.md) is an official module (hikaru90/ee-mod-calls, plan/phase-module-releases.md §10):
  // registered from its bundle; its approval gate is its manifest's approvalGated.
  // Calendar (plan/calendar.md) and GitHub repos (plan/github-drive.md) are official modules (plan/phase-module-releases.md §10):
  // registered from their bundles, self-seeded by their manifests (`system`).
  // The makers' hubs — the central Contribute board (plan/contribute-phone-home.md §3), the trace hub
  // (plan/traces-phone-home.md T3) and the sign-in relay (plan/phase-connect-relay.md R1) — are official
  // modules on the SDK (hikaru90/ee-mod-contribute-hub, -trace-hub, -connect-hub; plan/phase-module-repos.md wave 3a):
  // registered everywhere from their bundles, never self-seeded — off until the owner switches them on,
  // on the makers' instance only.
  // The central module hub (plan/phase-upgrades-u2.md §7) is an official module (modules/module-hub,
  // plan/phase-module-releases.md §10): registered everywhere from its bundle, never self-seeded.
  assistantManifest,
  // Domains (plan/domains-one-claim.md D2) is an official module (hikaru90/ee-mod-domains, plan/phase-module-releases.md §10):
  // registered from its bundle; it reads Email's mail domains through port email.mail-domains.
  // The company's own modules (plan/phase-upgrades-u2.md §8): the modules.* tools.
  companyModulesManifest,
] as const

/**
 * The modules every company starts with, self-seeded active once
 * (ensureSystemModulesActive). The plugins among them (a sidebar entry) can be
 * switched off in Settings → Plugins; the internal ones are the core.
 * Brand joined in C3: the style the owner picks is the whole app's look, so the
 * picker must never sit behind an activation step (its consequential acts stay
 * gated per tool: brand.visual_set_activate / brand.set_activate need approval,
 * the picker's choose is owner-only).
 */
export const SYSTEM_MODULE_IDS = [
  // Website is an official module since plan/phase-module-releases.md §10: the loader seeds it from its manifest (`system`).
  EMAIL_MODULE_ID,
  MEMBERS_MODULE_ID,
  // Memory (phase-cohesion C3): the owner's notes/tasks/projects/capture and the
  // agent's memory tools are core, never an optional extension.
  MEMORY_MODULE_ID,
  // Brand (C3) is an official module since plan/phase-module-releases.md §10: the loader seeds it
  // from its manifest (`system`), so the picker still never sits behind an activation step.
  // Messages (phase-workspace C1) is an official module since plan/phase-module-releases.md §10: the
  // loader seeds it from its manifest (`system`), so the team's chat is still on from the first boot.
  // Drive (plan/phase-workspace.md D1) is an official module since plan/phase-module-releases.md §10:
  // the loader seeds it from its manifest (`system`), so the company's files stay core, like Memory.
  // Contribute: everyone proposes improvements from the top bar; the agent picks them up.
  // An official module since plan/phase-module-releases.md §10, loaded from its bundle; its id stays
  // here (no import) because it is internal, and the loader's `system` seeding refuses an internal
  // module — this keeps it switched back on at every boot, as before.
  CONTRIBUTE_MODULE_ID,
  // Product signals (plan/traces-phone-home.md): on by default, the owner's switch in Settings → Company.
  // An official module since plan/phase-module-releases.md §10, loaded from its bundle; its id stays here
  // (no import) because it is internal, and the loader's `system` seeding refuses an internal module —
  // this keeps it switched back on at every boot, as before.
  TRACES_MODULE_ID,
  // Calls (plan/video-calls.md): video calls ring on any nucleus page; part of the OS.
  // An official module since plan/phase-module-releases.md §10, loaded from its bundle; its id stays
  // here (no import), so it is switched back on at every boot, as before.
  CALLS_MODULE_ID,
  // Contacts (plan/contribute-round-3.md W1) is an official module since step 3 of
  // plan/phase-module-releases.md: the loader seeds it from its manifest (`system`).
  // GitHub repos and Calendar are official modules since plan/phase-module-releases.md §10: the loader seeds them from their manifests (`system`).
  // Assistant (round 5): the shell's top bar and panel and the conversations — an
  // official plugin, switchable; the agent engine, registry and approvals stay core.
  ASSISTANT_MODULE_ID,
  // Domains (plan/domains-one-claim.md D2): a global setting, core like Members. An official module since
  // plan/phase-module-releases.md §10, loaded from its bundle; its id stays here (no import) because it is
  // internal, and the loader's `system` seeding refuses an internal module — as for traces.
  DOMAINS_MODULE_ID,
  // AI co-workers and the org chart (plan/phase-ai-coworkers.md C1): core like Members. An official module
  // since plan/phase-module-releases.md §10, loaded from its bundle; its id stays here (no import) because it
  // is internal, and the loader's `system` seeding refuses an internal module — as for traces.
  COWORKERS_MODULE_ID,
  // Modules (plan/phase-upgrades-u2.md §8): the company's own vibe-coded modules; core like Members.
  COMPANY_MODULES_MODULE_ID,
] as const

/** Tools that always require an approval decision before first execution. */
export const APPROVAL_REQUIRED_TOOLS: ReadonlySet<string> = new Set([
  // Company email (the one send tool): an agent's send waits for the owner's yes.
  'email.send_mail',
  // Email platform changes (domains, senders, suppressions) wait on the approval mode.
  ...EMAIL_PLATFORM_WRITE_TOOLS,
  // The inbox: working mail and mailboxes as the calling person (parity with Email › Inbox).
  ...EMAIL_INBOX_WRITE_TOOLS,
  // Brand: brand.set_activate, brand.visual_set_activate and the Social post delete wait on the
  // approval mode; an official module now, gated by its manifest's approvalGated (registerModuleTools).
  // Website (publish, GitHub connect/disconnect, app deploy/env): an official module now, gated by
  // its manifest's approvalGated (registerModuleTools).
  // Phase-3 M2: the agent's repo hands land on the instance repo here —
  // merging agent work into the company repo is an owner decision made in chat.
  'repo.merge',
  // Module lifecycle: ACTIVATING is the agent's own job (owner, 2026-10-20: the
  // harness fixes "module not active" itself — audited, reversible, no approval).
  // DEACTIVATING takes capability away from the company: the owner's yes in chat.
  'kernel.module_deactivate',
  // Members: inviting sends company mail to a person (external); a role change
  // grants or takes away rights (internal). Both wait on the approval mode.
  'members.invite',
  'members.set_role',
  // Groups decide who sees shared folders and channels: changing one is internal,
  // deleting one takes access away (destructive).
  'members.group_create',
  'members.group_update',
  'members.group_delete',
  // Removing a member takes their access away (destructive); a person's own profile
  // (what they are called, their names and picture) is internal.
  'members.remove',
  // Open join lets anyone with a verified email in as a member (public).
  'members.set_open_join',
  // AI co-workers (changing one, switching it on or off, a seat in the org chart) are an official module
  // now, gated by its manifest's approvalGated (registerModuleTools).
  'members.set_my_called',
  'members.set_my_name',
  'members.set_my_picture',
  // A person's own backup email (Contribute 979cad5c): mails a code to an address they give (internal).
  'members.set_my_backup_email',
  'members.verify_my_backup_email',
  'members.remove_my_backup_email',
  // Assistant: naming and compacting one's own conversation (internal).
  'assistant.conversation_rename',
  'assistant.conversation_compact',
  // Drive (writes, documents, archive, files, sheets, artifacts) is an official module now, gated by
  // its manifest's approvalGated (registerModuleTools).
  // Calls: ringing, booking meetings / inviting guests (external mail), removing a guest and
  // the Company Brain's switch and shares wait on the approval mode; an official module now, gated
  // by its manifest's approvalGated (registerModuleTools).
  // Calendar: changes to the person's calendar (and accepting a mailed appointment, which
  // sends an invitation) wait on the approval mode; an official module now, gated by its
  // manifest's approvalGated (registerModuleTools).
  // Contacts: an agent's adds, edits and logged contacts wait on the approval mode (internal);
  // an official module now, gated by its manifest's approvalGated (registerModuleTools).
  // Contribute: a proposal or vote made through the agent waits on the approval mode (internal);
  // an official module now, gated by its manifest's approvalGated (registerModuleTools).
  // Central board: revoking an install refuses it from now on (destructive for that install).
  'contribute_hub.revoke_install',
  // Company modules (plan/phase-upgrades-u2.md §8, D13): a deploy that widens nothing follows the mode.
  ...COMPANY_MODULES_GATED_TOOLS,
  // Demo: an official module now; its seed and guest access are gated by its manifest's approvalGated.
])

export type BootstrapKernelOptions = {
  /** Overrides the lazy per-request `getDb()` handle (tests inject fakes). */
  db?: DbHandle
  activations?: ActivationStore
  eventSink?: EventSink
  approvalStore?: ApprovalStore
  /** Overrides the DB-backed company approval mode (tests inject in-memory). */
  approvalMode?: ApprovalModeStore
  principals?: PrincipalStore
  /** Defaults to vcsCommitterFromEnv: off unless EE_VCS_REPO_DIR names the repository. */
  vcsCommitter?: VcsCommitter | null
  /** Overrides the repo engine (tests inject one with fake runners). */
  repoEngine?: RepoEngine
  /**
   * Row-level-security scope of every person's tool call (CB3). bootstrapKernel
   * wires the live one (src/lib/server/kernel/principal-scope.ts); a bare
   * buildKernel (in-memory specs) runs handlers as called.
   */
  principalScope?: PrincipalScope
  /** Told of each AI co-worker's tool call (KernelRegistryOptions.onCoworkerCall); the live kernel feeds presence. */
  onCoworkerCall?: (coworkerId: string, module: string) => void
}

/**
 * Build a fully wired kernel. Defaults are DB-backed (kernel_* tables) with a
 * lazy db provider so nothing connects until an operation actually runs;
 * inject fakes for in-memory use.
 */
/**
 * The email platform's mail domains and sending mode as port `email.mail-domains`
 * (plan/phase-module-releases.md §11), for the domains module. Lazy: building the kernel touches no database.
 */
function emailMailDomainsPort(): EmailMailDomains {
  return {
    list: async () => {
      const { emailPlatform } = await import('../src/lib/core-modules/email/platform/service')
      return (await emailPlatform().listDomains()).map((d) => ({
        name: d.name,
        sendable: d.sendable,
        receiving: d.receiving,
        records: d.records,
      }))
    },
    mode: async () => {
      const { emailPlatform } = await import('../src/lib/core-modules/email/platform/service')
      return emailPlatform().owlery.mode()
    },
    // "Use the free address" (plan/hosted-address.md H4); its refusals become the plain sentence Domains answers with.
    useHosted: async (mailDomain, by) => {
      const [{ emailPlatform, EmailPlatformError }, { HostTargetError }] = await Promise.all([
        import('../src/lib/core-modules/email/platform/service'),
        import('$lib/server/domains/targets'),
      ])
      try {
        const out = await emailPlatform().useHostedDomain(mailDomain, by)
        return { added: out.added, ready: out.domain.sendable, sender: out.sender }
      } catch (err) {
        if (err instanceof EmailPlatformError) throw new HostTargetError(err.message, { cause: err })
        throw err
      }
    },
  }
}

export function buildKernel(options: BootstrapKernelOptions = {}): WiredKernel {
  const db: DbHandle =
    options.db ??
    (async () => {
      // Kernel tables are company-level (no RLS, no tenant scoping): use the
      // request-scoped handle when one exists (MCP/web request paths), and a
      // pooled app handle otherwise so background consumers (orchestrator
      // poll loop, which runs outside any request/ALS context) still get a
      // working audit/activation/approval path. Per-user tools keep their own
      // scoped sessions regardless of which handle the kernel stores use.
      const { companyDb } = await import('$lib/server/db')
      return companyDb()
    })

  // Cached in-process (the plugin gate reads it per request); every switch is
  // announced so the other processes (the ee CLI, a second app slot) drop theirs.
  const activations =
    options.activations ??
    new CachedActivationStore(new DbActivationStore(db), {
      announce: (id) => notifyActivationChange(db, id),
    })
  const eventSink = options.eventSink ?? new DbEventSink(db)
  const approvalStore = options.approvalStore ?? new DbApprovalStore(db)
  const approvalMode = options.approvalMode ?? new DbApprovalModeStore(db)
  const principals = options.principals ?? new DbPrincipalStore(db)
  const vcsCommitter =
    options.vcsCommitter === undefined ? vcsCommitterFromEnv(process.env) : options.vcsCommitter

  const modules = new ModuleRegistry(activations)
  for (const manifest of moduleManifests) modules.register(manifest)

  const registry = new KernelRegistry({
    eventSink,
    activationStore: activations,
    approvalPolicy: new ModeAwareApprovalPolicy(APPROVAL_REQUIRED_TOOLS, approvalMode),
    approvalStore,
    vcsCommitter,
    ...(options.principalScope ? { principalScope: options.principalScope } : {}),
    ...(options.onCoworkerCall ? { onCoworkerCall: options.onCoworkerCall } : {}),
    // The company's plan on our hosting (plan/plan-limits.md); without one nothing is refused and nothing is read.
    planGate: async (tool) => (await import('$lib/server/plan')).planGate.assertTool(tool),
  })

  // Drive's ports (drive.files, drive.source-writer, drive.side-files) come from its official.ts (§11).

  // The orchestrator's "Connected GitHub repos" block, from the repos module's port, looked up on
  // every turn. Repos switched off (a plugin switched off is really off) or not installed: no block.
  const ports = portAccess(activations)
  provideConnectedReposPort(async () => {
    let connected: ReposConnectedPort
    try {
      connected = await ports.get<ReposConnectedPort>('repos.connected')
    } catch (err) {
      if (err instanceof KernelError && err.code === 'port_unavailable') return []
      throw err
    }
    return connected.list()
  })

  registerModuleTools(registry, modules, [
    ...createMemoryTools(),
    ...createEmailTools(),
    ...createRepoTools({
      engine: options.repoEngine ?? createRepoEngine({ eventSink }),
    }),
    ...createRoadmapTools(),
    ...createWebTools(),
    ...createOwleryTools(),
    ...createEmailPlatformTools(),
    ...createInboxTools(),
    ...createMembersTools(),
    // The interaction ledger (plan/phase-crm.md §3.1): Members owns its namespace.
    ...createInteractionsTools(),
    ...createAssistantTools(),
    ...createFollowUpTools(),
    // The company's own modules (plan/phase-upgrades-u2.md §8): lazy, so composing touches nothing.
    ...createCompanyModulesTools(
      liveCompanyModules({ registry, modules, activations, eventSink, db }).service,
    ),
  ])
  // The chat gateway's ports (the recap, an official module, sends through them): lazy.
  provideChatGatewayPorts()

  // Ports static core modules give official ones (plan/phase-module-releases.md §11): Email reads a
  // member's own mail for appointments and sends the invitation. (Messages gives Calls its
  // conversations and call lines from its own official.ts.)
  providePort('email.personal-mail', personalMailPort(), EMAIL_MODULE_ID)
  // contribute-hub.board (what every install shared, for Make a wish) comes from contribute-hub's official.ts.
  providePort('email.mail-domains', emailMailDomainsPort(), EMAIL_MODULE_ID)

  return {
    registry,
    modules,
    activations,
    principals,
    approvals: approvalStore,
    approvalMode,
    eventSink,
  }
}

/**
 * The modules a company starts with, self-seeded active. Owner, 2026-11-12:
 * everything with a sidebar entry is a plugin and can be switched off — so a
 * plugin is switched on once (it has no activation record yet) and a plugin
 * the owner switched off stays off. The core (internal: members, contribute)
 * cannot be switched off and is always switched back on. Idempotent; call
 * before using their tools.
 */
export async function ensureSystemModulesActive(kernel: WiredKernel): Promise<void> {
  // website owns hosting (substrate) and the GitHub source provider; github does
  // nothing until connected. email owns Owlery (SES); it does nothing until the
  // owner sets it up. Hosting mutations stay human-only (D11, requireHuman). memory owns
  // the notes/tasks/projects store and the agent's memory tools.
  const recorded = await kernel.activations.list()
  for (const id of SYSTEM_MODULE_IDS) {
    const core = kernel.modules.get(id)?.internal === true
    const seed = core ? recorded.get(id) !== true : !recorded.has(id)
    if (seed) await kernel.activations.set(id, true)
  }
}

let singleton: WiredKernel | null = null

/** Process-wide kernel (first call wins; later options are ignored). */
export function bootstrapKernel(options: BootstrapKernelOptions = {}): WiredKernel {
  if (!singleton) singleton = buildKernel({ principalScope: livePrincipalScope, onCoworkerCall: coworkerAtWork, ...options })
  return singleton
}

export type ChatGatewayBootOptions = {
  /** Process env (or any env record); TELEGRAM_BOT_TOKEN is required once chat-gateway is active. */
  env: Record<string, string | undefined>
  /** Overrides the pooled app DB handle (tests inject fakes). */
  db?: AppDatabase
}

/**
 * Chat-gateway boot stage of the Phase-0 path (kernel → orchestrator brain →
 * chat gateway): while the module is inactive this returns null and needs no
 * TELEGRAM_BOT_TOKEN; once active the token is mandatory (fail loud). The
 * gateway manifest and its tools (status + owner-only allowlist admin) are
 * registered here through the kernel's validated registration path.
 */
export async function bootstrapChatGateway(
  kernel: WiredKernel,
  brain: Brain,
  options: ChatGatewayBootOptions,
): Promise<ChatGatewayBoot | null> {
  if (!(await kernel.activations.get(CHAT_GATEWAY_MODULE_ID))) return null

  const db = options.db ?? (await pooledDb())
  const gatewayBoot = createChatGateway({
    env: options.env,
    db,
    eventSink: kernel.eventSink,
    brain,
  })

  kernel.modules.register(gatewayBoot.manifest)
  registerModuleTools(kernel.registry, kernel.modules, [
    gatewayBoot.statusTool,
    // A link names a member: the brain resolves who that is.
    ...createAllowlistAdminTools(gatewayBoot.allowlist, { personFor: (id) => brain.personFor(id) }),
  ])

  return gatewayBoot
}

/**
 * Background DB handle: a drizzle instance over the app pool. The poll loop
 * runs outside any request/ALS context, so request-scoped getDb() is not
 * available; kernel + gateway tables carry no RLS, while per-user tools
 * (memory, email) establish their own scoped sessions internally.
 */
async function pooledDb(): Promise<AppDatabase> {
  const { appSql, createScopedDrizzle } = await import('$lib/server/db')
  return createScopedDrizzle(appSql)
}

// ─── chat-gateway.owner-messenger (plan/phase-module-releases.md §11) ─────────
// The recap (an official module) reaches the owners through this port: the gateway's
// allowlist and a plain-text Telegram send. Provided with every kernel (the app, the CLI),
// whether or not the bot is configured: the send resolves the token at delivery time and
// fails loud there (chatGatewayEnv), it never stops boot. A switched-off chat gateway makes
// the port unavailable (port_unavailable, from the registry).

/** The live owner messenger: lazy, so providing it touches no database and reads no env. */
export function liveOwnerMessenger(
  env: Record<string, string | undefined> = process.env,
): ChatGatewayOwnerMessenger {
  return {
    allowlist: async () => new DbAllowlistStore(await pooledDb()).list(),
    sendText: async (chatId, text) => telegramClientFromEnv(env).sendMessage(chatId, text),
  }
}

/** Provides the chat gateway's ports (a static core module, so through `providePort`). */
export function provideChatGatewayPorts(
  messenger: ChatGatewayOwnerMessenger = liveOwnerMessenger(),
): void {
  providePort('chat-gateway.owner-messenger', messenger, CHAT_GATEWAY_MODULE_ID)
}
