import type { ChatGatewayBoot, RecapBoot } from '../../../modules/index'
import { building } from '$app/environment'
import { registerAdminTools } from '$lib/kernel/admin-bootstrap'
import { createPersonToolExecutor, type BackgroundRunHandle, type BackgroundRunInput } from '$lib/kernel/engines/durable'
import { DbJourneyStore, type JourneyStore } from '$lib/kernel/playbook'
import type { PersonDirectory } from '$lib/kernel/principals'
import type { WiredKernel } from '$lib/kernel/wiring'
import { createDurableEngine } from '$lib/server/agent/durable-engine'
import { ledgerSpentUsdToday } from '$lib/server/agent/ledger-spend'
import {
  bootstrapChatGateway,
  bootstrapRecap,
  bootstrapKernel,
  ensureSystemModulesActive,
  providePublishPort,
  startCompanyModules,
  type BootstrapKernelOptions,
} from '../../../modules/index'
import {
  bootstrapOrchestrator,
  type OrchestratorBoot,
  type OrchestratorGatewayStage,
  type OrchestratorStatus,
} from '../../../modules/orchestrator/bootstrap'
import { ORCHESTRATOR_PERSONA_PROMPT } from '../../../modules/orchestrator/brain'
import { markOfficialModulesReady } from '$lib/module-host/mount-table'
import { createEeAgentTool } from '../../cli/brain-tool'

/**
 * Startup composition root (phase-1b): kernel → orchestrator (the harness
 * runtime, hosting the durable engine via the orchestrator's engine
 * injection seam) → chat gateway + Telegram poll loop → recap module + its
 * scheduler tick.
 *
 * `bootApp()` is single-flight per process: the first call composes the boot
 * and memoizes the promise; every later call returns the same boot regardless
 * of options (first call wins, mirroring modules/index bootstrapKernel). A
 * FAILED boot is never cached — the rejection clears the memo so the next
 * call re-attempts a full, fresh composition (pinned by boot.spec.ts).
 *
 * HMR caveat (dev only): Vite may re-evaluate this module on edit, resetting
 * the memo — the next request then composes a fresh boot. Production
 * processes boot exactly once. The recap tick timer is guarded on globalThis
 * (cleared and re-armed per composition), so HMR re-compositions converge to
 * exactly ONE live timer pointing at the newest boot.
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
  /** Overrides bootstrapRecap (tests inject a fake/null stage). */
  bootstrapRecap?: typeof bootstrapRecap
  /** Overrides the DB-backed journey store (tests inject an in-memory one). */
  journeys?: JourneyStore
  /** Recap scheduler tick (default: start, 5-minute cadence; tests opt out). */
  recap?: { startTick?: boolean; intervalMs?: number }
  /**
   * The AI co-worker turns (plan/phase-ai-coworkers.md C3: the co-workers in the runtime,
   * the Messages trigger listener, the turn queue). Default: started (not while building);
   * specs without a database opt out.
   */
  coworkers?: { start?: boolean }
  /** The company's own modules (U2 module host): default started (not while building); specs opt out. */
  companyModules?: { start?: boolean }
  /** Our official modules from their bundles (plan/phase-module-releases.md §9): default loaded (not while building); specs opt out. */
  officialModules?: { start?: boolean }
}

export type AppBootStatus = {
  orchestrator: OrchestratorStatus
  /** True once the chat-gateway stage registered its manifest + tools on the kernel. */
  gatewayBooted: boolean
  /** True once the recap stage registered its manifest + tool on the kernel. */
  recapBooted: boolean
}

export type AppBoot = {
  kernel: WiredKernel
  orchestrator: OrchestratorBoot
  /** The full chat-gateway boot (manifest, tools, client) or null while inactive. */
  gateway: ChatGatewayBoot | null
  /** The recap module boot (scheduler included) or null while inactive. */
  recap: RecapBoot | null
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

/**
 * globalThis guard: across HMR re-evaluations only one recap tick may live.
 * A re-composition clears the previous timer and re-arms against the new boot.
 */
const recapTickHost = globalThis as { __eeRecapTick?: ReturnType<typeof setInterval> }

/** Tick cadence: the scheduler self-guards to one run per UTC day. */
function startRecapTick(recap: RecapBoot, intervalMs: number): void {
  if (recapTickHost.__eeRecapTick) clearInterval(recapTickHost.__eeRecapTick)
  recapTickHost.__eeRecapTick = setInterval(() => {
    void recap.scheduler.maybeRun(new Date()).catch((err: unknown) => {
      // The scheduler retries the same day; never let a tick kill the process.
      console.error('[recap] scheduler tick failed', err)
    })
  }, intervalMs)
}

/** globalThis guard: across HMR re-compositions only one set of co-worker turns may listen. */
const coworkerTurnsHost = globalThis as { __eeCoworkerTurns?: { stop(): void } }

/**
 * Starts the AI co-workers (C3): loads them into the runtime, listens to Messages as each of
 * them, resumes turns queued before a restart; stops on SIGTERM (no new turn is claimed) and
 * on a re-composition. Lazy: composing the boot touches no database. A failure is logged loud;
 * the rest of the app keeps running (like the durable warm-up).
 */
async function startCoworkers(kernel: WiredKernel, runtime: OrchestratorBoot['runtime']): Promise<void> {
  const [{ startCoworkerTurns }, { onShutdownSignal }] = await Promise.all([
    import('$lib/server/coworkers/live-turns'),
    import('./shutdown'),
  ])
  coworkerTurnsHost.__eeCoworkerTurns?.stop()
  const handle = await startCoworkerTurns({ registry: kernel.registry, runtime })
  coworkerTurnsHost.__eeCoworkerTurns = handle
  onShutdownSignal('AI co-worker turns', handle.stop)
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
  const recapFn = options.bootstrapRecap ?? bootstrapRecap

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
    providePublishPort((await import('$lib/server/module-hub/publish-port')).livePublishPort())
    void startCompanyModules(kernel.registry).catch((err: unknown) => {
      console.error('[modules] could not start the company modules at boot:', err)
    })
  }

  // Our official modules (plan/phase-module-releases.md §9), loaded from modules-dist/ into this
  // kernel; one that fails is logged loudly by the loader and the others (and the app) keep running.
  // Requests to module URLs wait for this (mount-table officialModulesReady).
  if (!building && (options.officialModules?.start ?? true)) {
    void (async () => {
      const [{ startOfficialModules }, { appSql }] = await Promise.all([
        import('$lib/module-host/boot'),
        import('$lib/server/db'),
      ])
      await startOfficialModules({ kernel, sql: appSql })
    })()
      .catch((err: unknown) => {
        console.error('[modules] could not load the official modules at boot:', err)
      })
      .finally(() => markOfficialModulesReady())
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
  })
  if (!building && (options.coworkers?.start ?? true)) {
    void startCoworkers(kernel, orchestrator.runtime).catch((err: unknown) => {
      console.error('[coworkers] could not start the AI co-workers at boot:', err)
    })
  }
  // Warm-up (crash-resume): open the harness now, not on the first chat turn.
  if (!building) {
    void durable.warmUp().catch((err: unknown) => {
      console.error('[durable] could not open the agent harness at boot:', err)
    })
  }

  // Recap module (agent C's stage, previously without a caller): activation-
  // gated, registers manifest + run_now tool through the kernel's validated
  // path. The scheduler tick lives here (composition root owns cadence).
  const recap = await recapFn(kernel, { env })
  if (recap && (options.recap?.startTick ?? true)) {
    startRecapTick(recap, options.recap?.intervalMs ?? 5 * 60_000)
  }

  return {
    kernel,
    orchestrator,
    gateway: gatewayBoot,
    recap,
    journeys,
    startBackgroundRun: durable.startBackgroundRun,
    status: () => ({
      orchestrator: orchestrator.status(),
      gatewayBooted: gatewayBoot !== null,
      recapBooted: recap !== null,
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
