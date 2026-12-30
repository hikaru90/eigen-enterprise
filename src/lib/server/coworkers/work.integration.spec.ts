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
 * AI Co-workers C6 on the test database (plan/phase-ai-coworkers.md §8): a
 * rhythm's due slot posts once across two app processes, and a task assigned
 * through tasks.assign is worked, commented and completed by the co-worker —
 * every piece real except the model: Postgres Messages, tasks, coworker_rhythm,
 * the coworker_run queue and its notices, the kernel registry (messages.*, tasks.* and
 * coworkers.* as the co-worker and the people), the core AgentRuntime on the durable engine on
 * a temp SQLite file, and the cost ledger. The model is the mock gateway's chat response shape,
 * scripted; the "tool call" to tasks.complete is made by the script through the registry
 * as the co-worker. The co-worker reports to a test person (its accountable
 * human), so the shared test database's owner does not matter. The co-workers and Messages
 * modules run from their locked bundles (test-fixtures.ts); two co-workers bundle instances
 * stand in for two app processes, each with its turns and its rhythms' tick.
 */
const DATABASE_URL = process.env.DATABASE_URL?.trim()

vi.mock('$lib/server/capture/capture-enrich-worker', () => ({ scheduleCaptureEnrichWorker: () => {} }))

describe.skipIf(!DATABASE_URL)('co-worker rhythms and assignments on Postgres with the mock gateway', () => {
  let fx: TurnsFixture
  let stateDir: string
  let script: (system: string) => Promise<string> = async () => 'unset'

  const reply = (content: string) => ({
    id: 'mock-completion',
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
  })

  beforeAll(async () => {
    stateDir = mkdtempSync(join(tmpdir(), 'ee-c6-'))
    const { withDbUser } = await import('$lib/server/db')
    const { logActivityCall } = await import('$lib/server/activity/log-call')
    const complete: GatewayCompleteFn = async (input) => {
      await withDbUser(input.userId, (db) => logActivityCall(db, input.userId, { provider: 'mock-gateway', operation: 'chat', baseCostUsd: 0.002 }))
      return reply(await script(input.messages.find((m) => m.role === 'system')?.content ?? ''))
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
    // Two app processes: each its own runtime and turns; one database queue.
    fx = await setUpTurnsFixture({
      processes: 2,
      rhythms: true,
      runtime: async (kernel) =>
        new AgentRuntime({
          registry: kernel.registry,
          isToolActive: async () => true,
          eventSink: new InMemoryEventSink(),
          engines: new Map([['durable', engine]]),
          spentUsdToday: ledgerSpentUsdToday,
        }) as never,
    })
    const marketing = await fx.asPerson<{ accountableHuman: unknown }>(fx.olga.id, 'coworkers.get', { user_id: fx.mkt.id })
    expect(marketing.accountableHuman).toMatchObject({ id: fx.olga.id, reason: 'chain' })
  }, 180_000)

  afterAll(async () => {
    vi.useRealTimers()
    await fx?.tearDown()
    if (stateDir) rmSync(stateDir, { recursive: true, force: true })
    const { resetDurableHarnessSingletonForTests } = await import('$lib/server/agent/durable-harness')
    resetDurableHarnessSingletonForTests()
  })

  it('a due rhythm slot posts once across two processes, and the accountable human gets the result in Needs you', async () => {
    const { mkt: marketing, olga: ann } = fx
    script = async () => 'Standup: email drafted, pricing next, no blockers.'
    const channel = await fx.channel(ann.id, 'standup')
    const mark = await fx.mark()
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date('2026-11-22T12:00:00Z'))
      const rhythm = await fx.asPerson<{ id: string; targetTitle: string; nextAt: string }>(fx.admin.id, 'coworkers.rhythm_create', {
        user_id: marketing.id,
        weekdays: ['MO', 'TU', 'WE', 'TH', 'FR'],
        time: '09:00',
        time_zone: 'Europe/Berlin',
        instruction: 'Post the marketing standup.',
        conversation_id: channel.id,
      })
      expect(rhythm).toMatchObject({ targetTitle: `#${channel.name}`, nextAt: '2026-11-23T08:00:00.000Z' })

      vi.setSystemTime(new Date('2026-11-23T08:00:20Z'))
      // Both processes' ticks at once: one takes the slot.
      await fx.tick()
      expect((await fx.runsSince(mark)).length).toBe(1)
      const rows = (await fx.settle({ since: mark, runs: 1 })).filter((r) => !mark.has(r.id))
      expect(rows).toHaveLength(1)
      const messages = await fx.topLevel(channel.id, ann.id)
      expect(messages.map((m) => [m.authorId, m.parentId, m.body])).toEqual([[marketing.id, null, 'Standup: email drafted, pricing next, no blockers.']])
      expect(rows[0]).toMatchObject({
        triggerKind: 'rhythm',
        status: 'done',
        rhythmId: rhythm.id,
        threadRootId: messages[0]!.id,
        triggerKey: `rhythm:${rhythm.id}:2026-11-23T08:00:00.000Z`,
      })
      expect(rows[0]!.costUsd).toBeGreaterThan(0)

      // Needs you: the accountable human sees it with a link to the post, and acknowledges it.
      type Notices = { notices: Array<{ run: { id: string }; href: string }> }
      const { notices } = await fx.asPerson<Notices>(ann.id, 'coworkers.needs_you', {})
      expect(notices.map((n) => [n.run.id, n.href])).toEqual([[rows[0]!.id, `/messages?c=${channel.id}&t=${messages[0]!.id}`]])
      await fx.asPerson(ann.id, 'coworkers.notice_seen', { run_id: rows[0]!.id })
      expect((await fx.asPerson<Notices>(ann.id, 'coworkers.needs_you', {})).notices).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  }, 60_000)

  it('tasks.assign to the co-worker: it works the task as itself, comments the result and completes it', async () => {
    const { mkt: marketing, olga: ann } = fx
    const mark = await fx.mark()
    script = async (system) => {
      const taskId = /Task id: (\S+)/.exec(system)?.[1]
      if (!taskId) throw new Error('the assignment prompt has no task id')
      await fx.asCoworker(marketing.id, 'tasks.complete', { task_id: taskId })
      return 'Drafted: "Calm software, now for teams." Done.'
    }
    const task = await fx.asPerson<{ id: string }>(ann.id, 'tasks.assign', {
      assignee_id: marketing.id,
      title: `Draft the launch email ${fx.tag}`,
      context: 'For the December list.',
    })
    const rows = (await fx.settle({ since: mark, runs: 1 })).filter((r) => !mark.has(r.id))
    expect(rows).toEqual([expect.objectContaining({ triggerKind: 'assignment', status: 'done', taskId: task.id, triggerKey: `task:${task.id}` })])
    const [t] = await fx.sql`select status from assigned_tasks where id = ${task.id}`
    expect(t!.status).toBe('done')
    const comments = await fx.sql`select author_id, body from assigned_task_comments where task_id = ${task.id}`
    expect(comments.map((c) => [c.author_id, c.body])).toEqual([[marketing.id, 'Drafted: "Calm software, now for teams." Done.']])
    // The assigner is also the accountable human here: one notice, linking to the task.
    expect((await fx.notices([rows[0]!.id])).map((n) => n.userId)).toEqual([ann.id])
  }, 60_000)
})
