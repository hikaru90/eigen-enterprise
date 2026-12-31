import type { ChatGatewayBoot } from '../../../modules/index'
import { building } from '$app/environment'
import { registerAdminTools } from '$lib/kernel/admin-bootstrap'
import { createPersonToolExecutor, type BackgroundRunHandle, type BackgroundRunInput } from '$lib/kernel/engines/durable'
import { DbJourneyStore, type JourneyStore } from '$lib/kernel/playbook'
import type { PersonDirectory } from '$lib/kernel/principals'
import type { WiredKernel } from '$lib/kernel/wiring'
import { markOfficialModulesReady, officialModulesLoading } from '$lib/module-host/mount-table'
import { createDurableEngine } from '$lib/server/agent/durable-engine'
import { liveQuestionBudget } from '$lib/server/agent/question-budget'
import { ledgerSpentUsdToday } from '$lib/server/agent/ledger-spend'
import { provideAgentRuntime, withdrawAgentRuntime } from '$lib/server/agent/runtime-host'
import {
  bootstrapChatGateway,
  bootstrapKernel,
  ensureSystemModulesActive,
  provideModuleStoreHub,
  providePublishPort,
  startCompanyModules,
  type BootstrapKernelOptions,
} from '../../../modules/index'
import {
  bootstrapOrchestrator,
  type OrchestratorBoot,
  type OrchestratorGatewayStage,
  type OrchestratorStatus,
} from '../core-modules/orchestrator/bootstrap'
import { ORCHESTRATOR_AGENT_ID, ORCHESTRATOR_PERSONA_PROMPT } from '../core-modules/orchestrator/brain'
import { createEeAgentTool } from '../../cli/brain-tool'

/**
 * Startup composition root (phase-1b): kernel → orchestrator (the harness
 * runtime, hosting the durable engine via the orchestrator's engine
 * injection seam) → chat gateway + Telegram poll loop. The recap is an official
 * module (its own repo, pinned in modules.lock.json): the module host loads its bundle and its
 * start() arms its tick.
 *
 * `bootApp()` is single-flight per process: the first call composes the boot
 * and memoizes the promise; every later call returns the same boot regardless
 * of options (first call wins, mirroring modules/index bootstrapKernel). A
 * FAILED boot is never cached — the rejection clears the memo so the next
 * call re-attempts a full, fresh composition (pinned by boot.spec.ts).
 *
 * HMR caveat (dev only): Vite may re-evaluate this module on edit, resetting
 * the memo — the next request then composes a fresh boot. Production
 * processes boot exactly once.
 *
 * Env is injectable and defaults to process.env; no other direct process.env
 * read happens here. Fail-loud rules are inherited from the stages: an active
 * chat-gateway without TELEGRAM_BOT_TOKEN aborts this boot (chatGatewayEnv),
 * while an inactive one needs no token and leaves the gateway/loop null.
 */

export type AppBootOptions = {
  /** Env for boot-time config (spend cap, gateway token rule). Defaults to process.env. */
  env?: Record<string, string | undefined>
  /** Overrides buildKernel (tests inject an in-memory kernel). */
  buildKernel?: (options?: BootstrapKernelOptions) => WiredKernel
  /** Overrides bootstrapOrchestrator (tests inject a fake stage). */
  bootstrapOrchestrator?: typeof bootstrapOrchestrator
  /** Overrides bootstrapChatGateway (tests inject a fake/null stage). */
  bootstrapChatGateway?: typeof bootstrapChatGateway
  /** Overrides the DB-backed journey store (tests inject an in-memory one). */
  journeys?: JourneyStore
  /** The company's own modules (U2 module host): default started (not while building); specs opt out. */
  companyModules?: { start?: boolean }
  /** Our official modules from their bundles (plan/phase-module-releases.md §9): default loaded (not while building); specs opt out. */
  officialModules?: { start?: boolean }
  /**
   * What the brain's turns carry about the company (plan/phase-brain-wiki.md W4): 'wiki' prepends the
   * company wiki's overview + index (budgeted) to every orchestrator turn; 'none' carries nothing.
   * The eval's wiki and hybrid arms set 'wiki'. Unset = PRODUCTION_BRAIN_TURN_CONTEXT.
   */
  brainTurnContext?: BrainTurnContext
}

export type BrainTurnContext = 'none' | 'wiki'

/**
 * Production turns' context. 2026-12-04 the owner chose hybrid (the wiki's overview + index on every
 * turn). 2026-12-10 (assistant cost ÷10): that block (up to 6,000 tokens) was prepended to every
 * user message and stayed in the conversation, so it was re-sent once per earlier turn on every
 * model call — the largest share of the ~50k tokens per call. Reading the wiki needs no model, so the
 * brain now reads it on demand: brain.wiki_index / brain.wiki_search / brain.wiki_read are pinned
 * direct tools and the persona prompt says to look there first (src/lib/core-modules/orchestrator/brain.ts).
 * Back to the block on every turn is this one line: 'none' → 'wiki'.
 */
export const PRODUCTION_BRAIN_TURN_CONTEXT: BrainTurnContext = 'none'

/** The wiki's turn block, read as the turn's person (their RLS session); privacy mode masks hidden members' names in it. */
async function wikiTurnBlock(personId: string): Promise<string | null> {
  const [{ wikiTurnContext }, { withDbUser }, { liveBrainPrivacy }] = await Promise.all([
    import('$lib/server/brain/wiki/turn-context'),
    import('$lib/server/db'),
    import('$lib/server/privacy'),
  ])
  const ctx = await withDbUser(personId, (db) => wikiTurnContext(db))
  if (ctx.mode === 'empty') return null
  const privacy = await withDbUser(personId, () => liveBrainPrivacy(personId))
  return privacy.text(ctx.markdown)
}

export type AppBootStatus = {
  orchestrator: OrchestratorStatus
  /** True once the chat-gateway stage registered its manifest + tools on the kernel. */
  gatewayBooted: boolean
}

export type AppBoot = {
  kernel: WiredKernel
  orchestrator: OrchestratorBoot
  /** The full chat-gateway boot (manifest, tools, client) or null while inactive. */
  gateway: ChatGatewayBoot | null
  /**
   * Durable journey store (the same instance the orchestrator runtime drives).
   * Exposed for onboarding: the founding interview opens its journey here.
   */
  journeys: JourneyStore
  /**
   * Start a durable background run (software-factory §3.1): its tools execute
   * as its person (`personId`, via the brain) through this kernel's registry, also after a restart.
   */
  startBackgroundRun(input: BackgroundRunInput): Promise<BackgroundRunHandle>
  status(): AppBootStatus
}

let bootPromise: Promise<AppBoot> | null = null

/**
 * The member directory the brain resolves its people through (background runs,
 * Telegram): lazy, so composing the boot touches no database.
 */
const lazyMemberDirectory: PersonDirectory = {
  personById: async (id) => (await import('$lib/server/auth/user-role')).personFor(id),
}

/** Lazy pooled-handle pattern of the kernel stores (request-scoped when inside ALS, pooled otherwise). */
async function kernelDbHandle() {
  const { appDbAsyncLocal, appSql, createScopedDrizzle } = await import('$lib/server/db')
  const scoped = appDbAsyncLocal.getStore()
  if (scoped) return scoped
  return createScopedDrizzle(appSql)
}

/** Process-wide app boot (first call wins; later options are ignored). */
export function bootApp(options: AppBootOptions = {}): Promise<AppBoot> {
  bootPromise ??= composeApp(options).catch((err: unknown) => {
    // A failed boot must not stick: clear the memo so the next call re-composes.
    bootPromise = null
    throw err
  })
  return bootPromise
}

async function composeApp(options: AppBootOptions): Promise<AppBoot> {
  const env = options.env ?? process.env
  // The process-wide kernel: routes call bootstrapKernel() and must get THIS
  // instance, with the admin tools and system modules registered below.
  const buildKernelFn = options.buildKernel ?? (() => bootstrapKernel())
  const orchestratorFn = options.bootstrapOrchestrator ?? bootstrapOrchestrator
  const gatewayFn = options.bootstrapChatGateway ?? bootstrapChatGateway

  // A re-composed boot (dev: Vite re-evaluated the server code in this process) runs on a new
  // kernel: the official modules it loads, and the co-workers' turns, wait for THIS boot's load and
  // runtime, never the previous composition's.
  withdrawAgentRuntime()
  const kernel = buildKernelFn()
  // The kernel admin surface (kernel.module_list / module_activate / approvals)
  // is part of the web server's kernel, not only the CLI's: the orchestrator's
  // remediation path (and its tool-error prompt) depends on it.
  await registerAdminTools(kernel, { db: kernelDbHandle })
  // Hosting, GitHub, email, members and memory are the company's system modules: on from the first boot.
  await ensureSystemModulesActive(kernel)
  // The company's own modules (plan/phase-upgrades-u2.md §4): their tools and sockets.
  if (!building && (options.companyModules?.start ?? true)) {
    // The box's hub client (stream C): publish, run reports, bundle re-fetch after a restore.
    const hub = await import('$lib/server/module-hub/publish-port')
    providePublishPort(hub.livePublishPort())
    provideModuleStoreHub(hub.liveModuleStoreHub())
    void startCompanyModules(kernel.registry).catch((err: unknown) => {
      console.error('[modules] could not start the company modules at boot:', err)
    })
  }

  // Our official modules (plan/phase-module-releases.md §9), loaded from modules-dist/ into this
  // kernel; one that fails is logged loudly by the loader and the others (and the app) keep running.
  // Requests to module URLs wait for this (mount-table officialModulesReady).
  if (!building && (options.officialModules?.start ?? true)) {
    // Every module role adds connections: the worst case must fit the database, or the app does
    // not start (plan/phase-module-tables.md, "Connection budget").
    await (await import('$lib/server/module-db-live')).assertLiveConnectionBudget()
    officialModulesLoading()
    void (async () => {
      const [{ startOfficialModules }, { appSql }, { liveModuleDatabases }] = await Promise.all([
        import('$lib/module-host/boot'),
        import('$lib/server/db'),
        import('$lib/server/module-db-live'),
      ])
      await startOfficialModules({ kernel, sql: appSql, databases: await liveModuleDatabases() })
    })()
      .catch((err: unknown) => {
        console.error('[modules] could not load the official modules at boot:', err)
      })
      .finally(() => markOfficialModulesReady())
    // Their event subscriptions (plan/phase-crm.md C0): kernel_events delivered to each active
    // module's handlers, one cursor per module in kernel_module_event_cursor (the company modules' table).
    const [{ startOfficialEventDelivery }, { DbCursorStore, dbEventBacklog, dbEventFeed }] = await Promise.all([
      import('$lib/module-host/subscriptions'),
      import('$lib/kernel/module-host/db-stores'),
    ])
    startOfficialEventDelivery({
      activations: kernel.activations,
      cursors: new DbCursorStore(kernelDbHandle),
      feed: dbEventFeed(kernelDbHandle),
      backlog: dbEventBacklog(kernelDbHandle),
    })
  } else markOfficialModulesReady()

  // Durable journey state: DB-backed via the same lazy pooled-handle pattern
  // the kernel stores use (request-scoped when inside ALS, pooled otherwise).
  const journeys: JourneyStore = options.journeys ?? new DbJourneyStore(kernelDbHandle)

  let gatewayBoot: ChatGatewayBoot | null = null
  const wireGateway = async (
    brain: Parameters<typeof bootstrapChatGateway>[1],
  ): Promise<OrchestratorGatewayStage | null> => {
    const boot = await gatewayFn(kernel, brain, { env })
    gatewayBoot = boot
    // Adapt the stage's real boot shape down to the kernel gateway port the
    // orchestrator consumes (TelegramGatewayLike + allowlist + sessions).
    return boot === null
      ? null
      : { gateway: boot.gateway, allowlist: boot.allowlist, sessions: boot.sessions }
  }

  // The durable engine is the orchestrator's only engine: the harness opens at
  // boot so turns a restart interrupted resume now.
  // Background runs execute their tools as their RECORDED person (via the brain) through
  // this kernel's registry (permission / approval / audit inherited).
  const durable = createDurableEngine({
    env,
    instructions: ORCHESTRATOR_PERSONA_PROMPT,
    runAsPrincipal: createPersonToolExecutor({ registry: kernel.registry, people: lazyMemberDirectory }),
    // The brain's reply budget: at most 12 model steps and the company's "most one answer may cost".
    questionBudget: liveQuestionBudget(ORCHESTRATOR_AGENT_ID),
  })
  const orchestrator = await orchestratorFn(kernel, wireGateway, {
    env,
    people: lazyMemberDirectory,
    engines: [['durable', durable.engine]],
    // The brain's ee CLI tool: every registry tool within the asking person's
    // reach, discovered on demand, run as them (plan/shared-memory-voice-agent-tools.md §3).
    metaTools: [createEeAgentTool({ registry: kernel.registry, activations: kernel.activations })],
    journeys,
    // Assisted onboarding facts (lazy DB import, like the journey store: boot
    // itself stays DB-free).
    onboardingFacts: async (personId) =>
      (await import('$lib/server/onboarding/assisted')).onboardingFactsFor(personId),
    // AI co-workers act as themselves: their daily cap is read from the real cost ledger.
    spentUsdToday: ledgerSpentUsdToday,
    ...((options.brainTurnContext ?? PRODUCTION_BRAIN_TURN_CONTEXT) === 'wiki' ? { wikiTurnContext: wikiTurnBlock } : {}),
    // What the person said before, read as them (their RLS session): their own chat's turns only.
    relatedMessages: async (personId, turn) => {
      const [{ withDbUser }, { relatedMessages }] = await Promise.all([
        import('$lib/server/db'),
        import('$lib/server/chat/conversation-search'),
      ])
      return withDbUser(personId, (db) => relatedMessages(db, personId, turn))
    },
    // The skills that fit a turn (Settings → Skills), read as whoever it acts as; co-workers have more of them than people.
    skillsForTurn: async (viewerId, text, kind) => (await import('$lib/server/skills/match')).liveSkillsForTurn(viewerId, text, kind),
  })
  // The agent runtime stays core; the AI co-workers (an official module, plan/phase-module-releases.md §10)
  // load themselves into it from their start(), which waits for it ($lib/server/agent/runtime-host).
  provideAgentRuntime(orchestrator.runtime)
  // Warm-up (crash-resume): open the harness now, not on the first chat turn.
  if (!building) {
    void durable.warmUp().catch((err: unknown) => {
      console.error('[durable] could not open the agent harness at boot:', err)
    })
  }

  return {
    kernel,
    orchestrator,
    gateway: gatewayBoot,
    journeys,
    startBackgroundRun: durable.startBackgroundRun,
    status: () => ({
      orchestrator: orchestrator.status(),
      gatewayBooted: gatewayBoot !== null,
    }),
  }
}

/**
 * The process-wide kernel, once boot has registered everything on it (admin
 * tools, system modules). Routes use this instead of bootstrapKernel() so a
 * request that arrives during startup never sees a half-registered kernel.
 */
export async function appKernel(): Promise<WiredKernel> {
  return (await bootApp()).kernel
}
