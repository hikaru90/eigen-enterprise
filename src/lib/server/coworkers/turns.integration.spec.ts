import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { AgentRuntime } from '$lib/kernel/agent-runtime'
import { DurableLoopEngine } from '$lib/kernel/engines/durable'
import { InMemoryEventSink } from '$lib/kernel/events'
import type { GatewayCompleteFn } from '$lib/server/agent/gateway-model'
import { setUpTurnsFixture, type TurnsFixture } from './test-fixtures'

/**
 * AI Co-workers C3 on the test database (plan/phase-ai-coworkers.md §8): a person
 * @mentions Marketing in #launch, Marketing pulls in GTM, GTM answers, Marketing
 * answers the person — every piece real except the model: Postgres Messages
 * (its bundle, the live LISTEN hub, the access contract), the coworker_run
 * queue, the kernel registry posting as each co-worker, the core AgentRuntime on the
 * durable engine on a temp SQLite file, the cost ledger. The model is the mock gateway's chat
 * response shape (scripts/mock-gateway-chat.mjs), scripted per co-worker; each
 * call writes its cost-log row the way the gateway does (the trace's group id,
 * billed to the caller). Two co-workers bundle instances stand in for two app processes
 * (test-fixtures.ts: the turns started by each one's start(), one database queue).
 */
const DATABASE_URL = process.env.DATABASE_URL?.trim()

vi.mock('$lib/server/capture/capture-enrich-worker', () => ({ scheduleCaptureEnrichWorker: () => {} }))

type Seen = { userId: string; model: string | undefined; system: string; traceId: string | undefined }

describe.skipIf(!DATABASE_URL)('co-worker turns on Postgres with the mock gateway', () => {
  let fx: TurnsFixture
  let stateDir: string
  const seen: Seen[] = []
  let script: (s: Seen, nthForUser: number) => string = () => 'unset'

  const reply = (content: string) => ({
    id: 'mock-completion',
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
  })

  beforeAll(async () => {
    stateDir = mkdtempSync(join(tmpdir(), 'ee-c3-'))
    const { withDbUser } = await import('$lib/server/db')
    const { logActivityCall } = await import('$lib/server/activity/log-call')
    const { getCurrentTraceGroupId } = await import('$lib/server/activity/trace-context')
    // The model: the mock gateway's response shape, scripted per co-worker; the gateway's cost-log row per call.
    const complete: GatewayCompleteFn = async (input) => {
      const s: Seen = {
        userId: input.userId,
        model: input.modelOverride,
        system: input.messages.find((m) => m.role === 'system')?.content ?? '',
        traceId: getCurrentTraceGroupId(),
      }
      seen.push(s)
      await withDbUser(input.userId, (db) =>
        logActivityCall(db, input.userId, { provider: 'mock-gateway', operation: 'chat', baseCostUsd: input.userId === fx.mkt.id ? 0.002 : 0.001 }),
      )
      return reply(script(s, seen.filter((x) => x.userId === input.userId).length))
    }

    const { getDurableHarness, resetDurableHarnessSingletonForTests } = await import('$lib/server/agent/durable-harness')
    const { InMemoryDurableConversationIndex } = await import('$lib/server/agent/conversation-index')
    resetDurableHarnessSingletonForTests()
    const harnessDeps = {
      env: { EE_AGENT_STATE_DIR: join(stateDir, 'agent') },
      index: new InMemoryDurableConversationIndex(),
      complete,
      onReport: () => {},
      runAsPrincipal: async () => {
        throw new Error('no background runs here')
      },
      mirrorResumedChatTurn: async () => {
        throw new Error('no chat mirror here')
      },
      onChatExchange: async () => {},
      onChatCompacted: async () => {},
      questionBudget: { beforeStep: async () => null },
    }
    const engine = new DurableLoopEngine({
      harness: {
        conversation: async (i) => (await getDurableHarness(harnessDeps)).engineHarness.conversation(i),
        startBackgroundRun: async (i) => (await getDurableHarness(harnessDeps)).engineHarness.startBackgroundRun(i),
      },
      instructions: 'You are the company brain.',
    })
    const { ledgerSpentUsdToday } = await import('$lib/server/agent/ledger-spend')

    // Two app processes: each its own runtime, turns and listener; one database queue.
    fx = await setUpTurnsFixture({
      processes: 2,
      runtime: async (kernel) =>
        new AgentRuntime({
          registry: kernel.registry,
          isToolActive: async () => true,
          eventSink: new InMemoryEventSink(),
          engines: new Map([['durable', engine]]),
          spentUsdToday: ledgerSpentUsdToday,
        }) as never,
    })
    // GTM reports to Marketing, Marketing to Olga: both answer to Olga, up the reports-to chain.
    await fx.asPerson(fx.admin.id, 'coworkers.update', { user_id: fx.gtm.id, reports_to_user_id: fx.mkt.id })
    const gtm = await fx.asPerson<{ accountableHuman: unknown }>(fx.olga.id, 'coworkers.get', { user_id: fx.gtm.id })
    expect(gtm.accountableHuman).toMatchObject({ id: fx.olga.id, reason: 'chain' })
    await Promise.all(fx.handles.map((h) => h.reload()))
  }, 90_000)

  afterAll(async () => {
    await fx?.tearDown()
    if (stateDir) rmSync(stateDir, { recursive: true, force: true })
    const { resetDurableHarnessSingletonForTests } = await import('$lib/server/agent/durable-harness')
    resetDurableHarnessSingletonForTests()
  })

  it('a person asks Marketing; Marketing pulls in GTM; GTM answers; Marketing answers the person — each as itself', async () => {
    const { mkt: marketing, gtm, olga: ann } = fx
    seen.length = 0
    script = (s, n) => {
      if (s.userId === marketing.id) return n === 1 ? `Story: calm software for small teams. @${gtm.slug} what price fits?` : `@${ann.handle} plan: launch with the calm story at $12 per seat (GTM).`
      return `$12 per seat, annual discount. @${marketing.slug} that fits the story.`
    }
    const mark = await fx.mark()
    const launch = await fx.channel(ann.id, 'launch')
    const root = await fx.post(ann.id, launch.id, `@${marketing.slug} plan the launch`)

    const rows = (await fx.settle({ since: mark, runs: 3 })).filter((r) => !mark.has(r.id))
    // Exactly one run per (co-worker, triggering message), although two processes heard each message.
    expect(rows.map((r) => [r.coworkerUserId, r.status])).toEqual([
      [marketing.id, 'done'],
      [gtm.id, 'done'],
      [marketing.id, 'done'],
    ])
    expect(new Set(rows.map((r) => `${r.coworkerUserId}:${r.triggerMessageId}`)).size).toBe(3)
    expect(rows.every((r) => r.threadRootId === root.id)).toBe(true)

    const thread = await fx.thread(root.id, ann.id)
    expect(thread.map((m) => m.authorId)).toEqual([ann.id, marketing.id, gtm.id, marketing.id])
    expect(thread[1]!.body).toContain(`@${gtm.slug}`)
    expect(thread[3]!.body).toContain('plan: launch with the calm story')

    // Each model request carried its own model and its own system prompt, billed to itself, in its run's trace.
    expect(seen.map((s) => [s.userId, s.model])).toEqual([
      [marketing.id, 'mistralai/mistral-large-4-0'],
      [gtm.id, 'mistralai/mistral-large-4-0'],
      [marketing.id, 'mistralai/mistral-large-4-0'],
    ])
    expect(seen[0]!.system).toContain(`You are ${marketing.name} (@${marketing.slug})`)
    expect(seen[0]!.system).not.toContain('You are the company brain.')
    expect(seen[1]!.system).toContain(`You are ${gtm.name} (@${gtm.slug})`)
    expect(seen[1]!.system).toContain('Story: calm software for small teams.')
    expect(seen.map((s) => s.traceId)).toEqual(rows.map((r) => r.id))

    // Costs land on each co-worker's own user id, and each run carries its trace's cost.
    const costs = await fx.sql`
      select user_id, group_id, total_cost_usd from activity_call_log where user_id = any(${[marketing.id, gtm.id]}) and provider = 'mock-gateway'`
    expect(costs.map((c) => c.user_id).sort()).toEqual([marketing.id, marketing.id, gtm.id].sort())
    for (const r of rows) {
      const own = costs.filter((c) => c.group_id === r.id)
      expect(own).toHaveLength(1)
      expect(own[0]!.user_id).toBe(r.coworkerUserId)
      expect(r.costUsd).toBeCloseTo(Number(own[0]!.total_cost_usd), 6)
      expect(r.costUsd).toBeGreaterThan(0)
    }
  }, 60_000)

  it('a scripted ping-pong stops at 8 co-worker turns with a visible note @mentioning the accountable human', async () => {
    const { mkt: marketing, gtm, olga: ann } = fx
    seen.length = 0
    script = (s, n) => (s.userId === marketing.id ? `ping ${n} @${gtm.slug}` : `pong ${n} @${marketing.slug}`)
    const mark = await fx.mark()
    const loop = await fx.channel(ann.id, 'loop')
    const root = await fx.post(ann.id, loop.id, `@${marketing.slug} start the ping-pong`)

    const rows = (await fx.settle({ since: mark, runs: 9, timeoutMs: 75_000 })).filter((r) => !mark.has(r.id))
    expect(rows.map((r) => r.status)).toEqual([...Array<string>(8).fill('done'), 'stopped'])
    expect(rows[8]).toMatchObject({ stopReason: 'thread_budget' })
    expect(seen).toHaveLength(8)
    const thread = await fx.thread(root.id, ann.id)
    expect(thread).toHaveLength(1 + 8 + 1)
    const note = thread.at(-1)!
    expect(note.authorId).toBe(marketing.id)
    expect(note.body).toContain('this thread had 8 AI co-worker turns in a row without a person')
    expect(note.body).toContain(`@${ann.handle}`)
  }, 90_000)
})
