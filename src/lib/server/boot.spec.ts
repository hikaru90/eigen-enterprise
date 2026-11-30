import type { ChatGatewayBoot } from '../../../modules/index'
import type { OrchestratorBoot, OrchestratorStatus } from '../../../modules/orchestrator/bootstrap'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { InMemoryJourneyStore } from '$lib/kernel/playbook'
import type { WiredKernel } from '$lib/kernel/wiring'

const mocks = vi.hoisted(() => ({
  buildKernel: vi.fn(),
  bootstrapKernel: vi.fn(),
  bootstrapOrchestrator: vi.fn(),
  bootstrapChatGateway: vi.fn(),
  registerAdminTools: vi.fn(async () => undefined),
  startCoworkerTurns: vi.fn(async () => ({ stop: () => {} })),
}))

vi.mock('$lib/kernel/admin-bootstrap', () => ({ registerAdminTools: mocks.registerAdminTools }))
vi.mock('$lib/server/coworkers/live-turns', () => ({ startCoworkerTurns: mocks.startCoworkerTurns }))

vi.mock('../../../modules/index', () => ({
  buildKernel: mocks.buildKernel,
  bootstrapKernel: mocks.bootstrapKernel,
  bootstrapChatGateway: mocks.bootstrapChatGateway,
  ensureSystemModulesActive: async () => {},
  providePublishPort: () => {},
  startCompanyModules: async () => {},
}))
vi.mock('$lib/server/module-hub/publish-port', () => ({ livePublishPort: () => ({}) }))
vi.mock('../../../modules/orchestrator/bootstrap', () => ({
  bootstrapOrchestrator: mocks.bootstrapOrchestrator,
}))

type OrchestratorCall = {
  kernel: WiredKernel
  options: { env: Record<string, string | undefined>; engines?: Array<[string, unknown]> }
}

/** What the (fake) orchestrator handed to wireGateway — the adaptation's output. */
const orchestratorCalls: OrchestratorCall[] = []
const stagesFromWireGateway: Array<Record<string, unknown> | null> = []

function fakeKernel(): WiredKernel {
  return {
    registry: {},
    modules: {},
    activations: {},
    principals: {},
    approvals: {},
    eventSink: {},
  } as unknown as WiredKernel
}

function fakeGatewayBoot(): ChatGatewayBoot {
  return {
    manifest: { id: 'chat-gateway' },
    statusTool: { name: 'chat-gateway.status' },
    gateway: { runCycle: async (offset: number) => offset },
    client: {},
    allowlist: {},
    sessions: {},
  } as unknown as ChatGatewayBoot
}

function installFakeOrchestrator(): void {
  mocks.bootstrapOrchestrator.mockImplementation(
    async (
      kernel: WiredKernel,
      wireGateway: (brain: unknown) => Promise<Record<string, unknown> | null>,
      options: OrchestratorCall['options'],
    ) => {
      orchestratorCalls.push({ kernel, options })
      const brain = { respond: async () => 'fake-brain' }
      const stage = await wireGateway(brain)
      stagesFromWireGateway.push(stage)
      return {
        kernel,
        runtime: {},
        brain,
        gateway: stage?.gateway ?? null,
        allowlist: stage?.allowlist ?? null,
        sessions: stage?.sessions ?? null,
        loop: null,
        status: (): OrchestratorStatus =>
          stage
            ? { chatGateway: 'active', loopRunning: false }
            : { chatGateway: 'inactive', loopRunning: false },
      } as unknown as OrchestratorBoot
    },
  )
}

beforeEach(() => {
  // boot.ts memoizes per module instance — reset for a fresh memo per test.
  vi.resetModules()
  vi.clearAllMocks()
  orchestratorCalls.length = 0
  stagesFromWireGateway.length = 0
  mocks.buildKernel.mockImplementation(fakeKernel)
  mocks.bootstrapKernel.mockImplementation(fakeKernel)
  mocks.bootstrapChatGateway.mockResolvedValue(null)
  installFakeOrchestrator()
})

describe('bootApp — startup composition root', () => {
  it('registers the kernel admin tools on the web kernel before the orchestrator boots', async () => {
    const { bootApp } = await import('./boot')

    const boot = await bootApp({ env: {} })

    expect(mocks.registerAdminTools).toHaveBeenCalledTimes(1)
    expect(mocks.registerAdminTools.mock.calls[0][0]).toBe(boot.kernel)
    expect(mocks.registerAdminTools.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.bootstrapOrchestrator.mock.invocationCallOrder[0]!,
    )
  })

  it('is single-flight: overlapping and later calls return the same boot (one composition)', async () => {
    const { bootApp } = await import('./boot')

    const [a, b] = await Promise.all([bootApp({ env: {} }), bootApp({ env: {} })])
    expect(a).toBe(b)
    expect(mocks.bootstrapKernel).toHaveBeenCalledTimes(1)
    expect(mocks.bootstrapOrchestrator).toHaveBeenCalledTimes(1)
    expect(mocks.bootstrapChatGateway).toHaveBeenCalledTimes(1)

    // Later calls return the memoized boot; different options are ignored.
    const c = await bootApp({ env: { DIFFERENT: 'ignored' } })
    expect(c).toBe(a)
    expect(mocks.bootstrapKernel).toHaveBeenCalledTimes(1)
    expect(mocks.bootstrapOrchestrator).toHaveBeenCalledTimes(1)
  })

  it('hosts only the durable engine via the orchestrator engines seam, and injects env', async () => {
    const { bootApp } = await import('./boot')
    const env = { EE_HARNESS_SPEND_CAP_USD: '5' }

    const boot = await bootApp({ env })

    expect(mocks.bootstrapOrchestrator).toHaveBeenCalledTimes(1)
    const [kernelArg, , optionsArg] = mocks.bootstrapOrchestrator.mock.calls[0]
    expect(kernelArg).toBe(boot.kernel)
    expect(optionsArg.engines.map(([id]: [string]) => id)).toEqual(['durable'])
    expect(optionsArg.env).toBe(env)
  })

  it('hands the composed kernel and orchestrator brain to the gateway stage (env injected)', async () => {
    const { bootApp } = await import('./boot')
    const gwBoot = fakeGatewayBoot()
    mocks.bootstrapChatGateway.mockResolvedValue(gwBoot)
    const env = { TELEGRAM_BOT_TOKEN: 'token' }

    const boot = await bootApp({ env })

    const [kernelArg, brainArg, optionsArg] = mocks.bootstrapChatGateway.mock.calls[0]
    expect(kernelArg).toBe(boot.kernel)
    expect(brainArg).toBe(boot.orchestrator.brain)
    expect(optionsArg).toEqual({ env })

    // The stage's real boot is adapted down to the kernel gateway port —
    // exactly { gateway, allowlist, sessions }, no module internals leak.
    expect(stagesFromWireGateway[0]).toEqual({
      gateway: gwBoot.gateway,
      allowlist: gwBoot.allowlist,
      sessions: gwBoot.sessions,
    })

    // The full gateway boot is still exposed for hooks/tests.
    expect(boot.gateway).toBe(gwBoot)
    expect(boot.status()).toEqual({
      orchestrator: { chatGateway: 'active', loopRunning: false },
      gatewayBooted: true,
    })
  })

  it('AI co-workers (C3): the runtime gets the cost ledger, and the co-worker turns start on the boot kernel and runtime', async () => {
    const { bootApp } = await import('./boot')
    const { ledgerSpentUsdToday } = await import('$lib/server/agent/ledger-spend')
    const boot = await bootApp({ env: {} })
    expect((orchestratorCalls[0]!.options as { spentUsdToday?: unknown }).spentUsdToday).toBe(ledgerSpentUsdToday)
    await vi.waitFor(() =>
      expect(mocks.startCoworkerTurns).toHaveBeenCalledWith({ registry: boot.kernel.registry, runtime: boot.orchestrator.runtime }),
    )
  })

  it('AI co-workers: a boot that opts out starts none', async () => {
    const { bootApp } = await import('./boot')
    const boot = await bootApp({ env: {}, coworkers: { start: false } })
    await new Promise((r) => setTimeout(r, 10))
    const calls = mocks.startCoworkerTurns.mock.calls as unknown as Array<[{ registry: unknown }]>
    expect(calls.filter(([input]) => input.registry === boot.kernel.registry)).toEqual([])
  })

  it('inactive gateway stage: no gateway boot and status reflects it', async () => {
    const { bootApp } = await import('./boot')

    const boot = await bootApp({ env: {} })

    expect(boot.gateway).toBeNull()
    expect(boot.orchestrator.gateway).toBeNull()
    expect(boot.orchestrator.loop).toBeNull()
    expect(stagesFromWireGateway[0]).toBeNull()
    expect(boot.status()).toEqual({
      orchestrator: { chatGateway: 'inactive', loopRunning: false },
      gatewayBooted: false,
    })
  })

  it('defaults: the process-wide kernel (bootstrapKernel) — the same one every route gets — and process.env', async () => {
    const { bootApp } = await import('./boot')

    await bootApp()

    // One kernel per process: routes calling bootstrapKernel() must see the
    // admin tools and system modules boot registers (no second kernel).
    expect(mocks.bootstrapKernel).toHaveBeenCalledWith()
    expect(mocks.buildKernel).not.toHaveBeenCalled()
    expect(mocks.bootstrapOrchestrator.mock.calls[0][2].env).toBe(process.env)
    expect(mocks.bootstrapChatGateway.mock.calls[0][2].env).toBe(process.env)
  })

  it('fails loud when the gateway stage throws; a failed boot is not cached (retry re-composes)', async () => {
    const { bootApp } = await import('./boot')
    mocks.bootstrapChatGateway.mockRejectedValue(new Error('TELEGRAM_BOT_TOKEN is not set'))

    // Overlapping calls share one composition even in failure — both reject.
    const results = await Promise.allSettled([bootApp({ env: {} }), bootApp({ env: {} })])
    expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected'])
    const reason = (results[0] as PromiseRejectedResult).reason as Error
    expect(reason.message).toMatch(/TELEGRAM_BOT_TOKEN/)
    expect((results[1] as PromiseRejectedResult).reason).toBe(reason)
    expect(mocks.bootstrapKernel).toHaveBeenCalledTimes(1)
    expect(mocks.bootstrapOrchestrator).toHaveBeenCalledTimes(1)

    // Recovery: the next call composes a fresh boot (new kernel, stages rerun).
    mocks.bootstrapChatGateway.mockResolvedValue(null)
    const retry = await bootApp({ env: {} })
    expect(mocks.bootstrapKernel).toHaveBeenCalledTimes(2)
    expect(mocks.bootstrapOrchestrator).toHaveBeenCalledTimes(2)
    expect(retry.kernel).not.toBe(orchestratorCalls[0].kernel)
    expect(retry.status().gatewayBooted).toBe(false)
  })
})

/**
 * The recap left the core build (plan/phase-module-releases.md §10): boot no longer composes a recap
 * stage (AppBoot.recap, status().recapBooted and options.recap are gone). The module host loads it
 * and calls its start(ctx) / stop(); the same facts hold through the loaded module.
 */
describe('recap: an official module, its tick armed by start() and cleared by stop()', () => {
  type RecapOfficial = {
    start: (ctx: unknown) => void
    stop: () => void
  }
  async function recapModule(): Promise<RecapOfficial> {
    return (await import('../../../modules/recap/official')).default as unknown as RecapOfficial
  }
  /** A module context whose recap activation is observable: every scheduler tick asks it first. */
  function recapCtx(isActive: () => Promise<boolean>) {
    const asked: string[] = []
    const ctx = {
      eventSink: {},
      activations: {
        get: async (id: string) => {
          asked.push(id)
          return isActive()
        },
      },
      ports: { get: async () => ({}) },
    }
    return { ctx, ticks: () => asked.filter((id) => id === 'recap').length }
  }

  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(async () => {
    ;(await recapModule()).stop()
    vi.useRealTimers()
  })

  it('boot composes no recap stage: status reports the orchestrator and the gateway only', async () => {
    const { bootApp } = await import('./boot')
    const boot = await bootApp({ env: {} })
    expect(Object.keys(boot.status()).sort()).toEqual(['gatewayBooted', 'orchestrator'])
    expect('recap' in boot).toBe(false)
  })

  it('start() ticks the scheduler on a 5-minute cadence (inactive recap: each tick only checks the switch)', async () => {
    const recap = await recapModule()
    const { ctx, ticks } = recapCtx(async () => false)
    recap.start(ctx)
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(ticks()).toBe(2)
  })

  it('stop() clears the tick', async () => {
    const recap = await recapModule()
    const { ctx, ticks } = recapCtx(async () => false)
    recap.start(ctx)
    recap.stop()
    await vi.advanceTimersByTimeAsync(30 * 60_000)
    expect(ticks()).toBe(0)
  })

  it('a second start() (a version swap) replaces the previous timer: exactly one tick per cadence', async () => {
    const recap = await recapModule()
    const first = recapCtx(async () => false)
    const second = recapCtx(async () => false)
    recap.start(first.ctx)
    recap.start(second.ctx)
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(first.ticks()).toBe(0)
    expect(second.ticks()).toBe(1)
  })

  it('a throwing scheduler tick does not kill the interval', async () => {
    const recap = await recapModule()
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    let calls = 0
    const { ctx } = recapCtx(async () => {
      calls += 1
      if (calls === 1) throw new Error('telegram down')
      return false
    })
    recap.start(ctx)
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(calls).toBe(2)
    expect(errSpy).toHaveBeenCalled()
    errSpy.mockRestore()
  })
})

describe('bootApp — journey store composition', () => {
  it('injects a DB-backed journey store into the orchestrator stage', async () => {
    // Resolve from the same (reset) module registry the fresh boot uses.
    const { bootApp } = await import('./boot')
    const { DbJourneyStore: FreshDbJourneyStore } = await import('$lib/kernel/playbook')

    await bootApp({ env: {} })

    const optionsArg = mocks.bootstrapOrchestrator.mock.calls[0][2]
    expect(optionsArg.journeys).toBeInstanceOf(FreshDbJourneyStore)
  })

  it('honors an injected journey store override', async () => {
    const { bootApp } = await import('./boot')
    const journeys = new InMemoryJourneyStore()

    await bootApp({ env: {}, journeys })

    const optionsArg = mocks.bootstrapOrchestrator.mock.calls[0][2]
    expect(optionsArg.journeys).toBe(journeys)
  })
})
