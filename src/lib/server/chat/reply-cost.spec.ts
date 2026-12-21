import { describe, expect, it, vi } from 'vitest'

vi.mock('$lib/server/activity/trace-cost', () => ({ readTraceCostLive: vi.fn() }))
vi.mock('$lib/server/ai-usage/billing-env', () => ({ aiBillingFromEnv: () => null }))

import type { AiBilling } from '$lib/ai-usage/billing'
import { captureTrace, getCurrentTraceGroupId, trackTraceWork } from '$lib/server/activity/trace-context'
import type { TraceCallRow } from '$lib/server/activity/trace-cost'
import { markQuestionEnded } from '$lib/server/agent/final-step'
import { foldReplyCost, readReplyCost, replyCostPartOf, REPLY_UNATTRIBUTED_KEY, runMeasuredTurn } from './reply-cost'

const row = (over: Partial<TraceCallRow> = {}): TraceCallRow => ({
  tool: null,
  task: 'assistant.turn',
  provider: 'endpoint',
  totalCostUsd: '0.001200',
  baseCostUsd: '0.001000',
  promptTokens: 100,
  completionTokens: 20,
  ...over,
})

const billing: AiBilling = { currency: 'EUR', markup: 2, usdToEur: 0.9, rateDay: '2026-12-14' }

describe('runMeasuredTurn', () => {
  it('runs the reply in the trace the caller made, and hands that trace back', async () => {
    let seen: string | undefined
    const turn = await runMeasuredTurn('trace-1', async () => {
      seen = getCurrentTraceGroupId()
      return 'Hello.'
    })
    expect(turn).toEqual({ value: 'Hello.', traceId: 'trace-1', budgetEnd: null })
    expect(seen).toBe('trace-1')
    expect(getCurrentTraceGroupId()).toBeUndefined()
  })

  it('hands back that the reply was its question’s last step, as the harness marked it on the trace (wish 8571682b)', async () => {
    const turn = await runMeasuredTurn('trace-2', async () => {
      // The harness re-enters the turn's trace from a capture (durable-harness.ts) and marks it there.
      markQuestionEnded(captureTrace()!, 'cost')
      return 'Here is what I have so far.'
    })
    expect(turn.budgetEnd).toBe('cost')
  })
})

describe('replyCostPartOf (structure only: the row’s tool and task)', () => {
  it('a row a tool made is that tool’s, whatever its task', () => {
    expect(replyCostPartOf({ tool: 'brain.search', task: 'assistant.turn' })).toEqual({ kind: 'tool', key: 'brain.search' })
  })
  it('the agent’s own turn rows are the answer', () => {
    expect(replyCostPartOf({ tool: null, task: 'assistant.turn' })).toEqual({ kind: 'answer', key: 'assistant.turn' })
  })
  it('everything else is background work by task; no task → the unattributed key', () => {
    expect(replyCostPartOf({ tool: null, task: 'memory.enrich' })).toEqual({ kind: 'background', key: 'memory.enrich' })
    expect(replyCostPartOf({ tool: null, task: null })).toEqual({ kind: 'background', key: REPLY_UNATTRIBUTED_KEY })
    expect(replyCostPartOf({ tool: '  ', task: null })).toEqual({ kind: 'background', key: REPLY_UNATTRIBUTED_KEY })
  })
})

describe('foldReplyCost', () => {
  const rows = [
    row(),
    row({ totalCostUsd: '0.000800', promptTokens: 50, completionTokens: 10 }),
    row({ tool: 'brain.search', task: 'brain.answer', totalCostUsd: '0.002000', promptTokens: 300, completionTokens: null }),
    row({ task: 'memory.enrich', totalCostUsd: '0.000500', promptTokens: null, completionTokens: null }),
    row({ task: null, totalCostUsd: '0.000100', promptTokens: 5, completionTokens: 5 }),
  ]

  it('every row lands in exactly one part; the total is the sum of the parts; background tokens count too', () => {
    const cost = foldReplyCost(rows, null, true)
    expect(cost).toEqual({
      costUsd: 0.0046,
      tokens: 100 + 20 + 50 + 10 + 300 + 5 + 5,
      modelCalls: 5,
      settled: true,
      parts: [
        { kind: 'answer', key: 'assistant.turn', costUsd: 0.002, calls: 2 },
        { kind: 'tool', key: 'brain.search', costUsd: 0.002, calls: 1 },
        { kind: 'background', key: 'memory.enrich', costUsd: 0.0005, calls: 1 },
        { kind: 'background', key: REPLY_UNATTRIBUTED_KEY, costUsd: 0.0001, calls: 1 },
      ],
    })
    expect(cost.parts!.reduce((n, p) => n + p.calls, 0)).toBe(cost.modelCalls)
  })

  it('with billing: € invoiced per part and in total from the provider USD of eigenInference rows only', () => {
    const cost = foldReplyCost(
      [
        row({ provider: 'platform', baseCostUsd: '0.001000' }),
        row({ provider: 'platform', tool: 'brain.search', baseCostUsd: '0.002000' }),
        row({ provider: 'endpoint', task: 'memory.enrich', baseCostUsd: '0.005000' }),
      ],
      billing,
      false,
    )
    expect(cost.invoicedEur).toBeCloseTo(0.003 * 2 * 0.9, 8)
    expect(cost.settled).toBe(false)
    expect(cost.parts!.map((p) => [p.key, p.invoicedEur])).toEqual([
      ['assistant.turn', 0.0018],
      ['brain.search', 0.0036],
      ['memory.enrich', 0],
    ])
  })

  it('no billing: no € anywhere (USD as logged)', () => {
    const cost = foldReplyCost([row({ provider: 'platform' })], null, true)
    expect(cost.invoicedEur).toBeUndefined()
    expect(cost.parts![0]!.invoicedEur).toBeUndefined()
  })

  it('a reply with no rows costs nothing, with no parts', () => {
    expect(foldReplyCost([], null, true)).toEqual({ costUsd: 0, tokens: 0, modelCalls: 0, settled: true, parts: [] })
  })

  it('a malformed amount fails loud', () => {
    expect(() => foldReplyCost([row({ totalCostUsd: 'NaN' })], null, true)).toThrow(/not a non-negative number/)
    expect(() => foldReplyCost([row({ baseCostUsd: '-1', provider: 'platform' })], null, true)).toThrow(/provider cost/)
    expect(() => foldReplyCost([row({ promptTokens: 1.5 })], null, true)).toThrow(/prompt tokens/)
  })
})

describe('readReplyCost (settled)', () => {
  it('settled when nothing is open, in process or in the database', async () => {
    const source = vi.fn(async () => ({ rows: [row()], workPending: false }))
    expect((await readReplyCost(source, 'trace-a', null)).settled).toBe(true)
    expect(source).toHaveBeenCalledWith('trace-a')
  })

  it('"so far" while the database still holds open work of the trace', async () => {
    const source = async () => ({ rows: [row()], workPending: true })
    expect((await readReplyCost(source, 'trace-b', null)).settled).toBe(false)
  })

  it('"so far" while in-process work of the trace runs (trackTraceWork), settled once it ended', async () => {
    const source = async () => ({ rows: [row()], workPending: false })
    let finish!: () => void
    const work = trackTraceWork('trace-c', () => new Promise<void>((resolve) => (finish = resolve)))
    expect((await readReplyCost(source, 'trace-c', null)).settled).toBe(false)
    finish()
    await work
    expect((await readReplyCost(source, 'trace-c', null)).settled).toBe(true)
  })
})
