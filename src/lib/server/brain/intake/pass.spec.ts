import type { BrainPassRecord, BrainQueueItem } from './types'
import { describe, expect, it, vi } from 'vitest'
import { getCurrentTraceGroupId, openTraceWork, runWithTrace } from '$lib/server/activity/trace-context'
import { LlmDailyCapError, LlmHttpError, LlmTimeoutError } from '$lib/server/llm/errors'
import { brainIntakeConcurrency, brainItemsPerPass, isTransientFailure, passStopOf, runIntakePass, type IntakePassDeps } from './pass'

const item = (n: number): BrainQueueItem => ({
  id: `i${n}`,
  sourceModule: 'messages',
  sourceKind: 'message',
  sourceId: `m${n}`,
  version: 1,
  ownerUserId: 'anna',
  audience: { kind: 'company' },
  title: '',
  text: `message ${n}`,
  occurredAt: new Date('2026-12-01T10:00:00Z'),
  ref: `/m/messages/${n}`,
  deleted: false,
})

function harness(n: number, process: (item: BrainQueueItem) => Promise<{ costUsd?: number; calls?: number }>) {
  const queue = Array.from({ length: n }, (_, i) => item(i))
  const marked: { id: string; ok: boolean; retry?: boolean }[] = []
  const released: string[] = []
  const passes: BrainPassRecord[] = []
  const deps: IntakePassDeps = {
    claim: vi.fn(async (limit: number) => queue.splice(0, limit)),
    process,
    mark: vi.fn(async (it: BrainQueueItem, r) => {
      marked.push(r.ok ? { id: it.id, ok: true } : { id: it.id, ok: false, retry: r.retry })
      return true
    }),
    release: vi.fn(async (ids: readonly string[]) => {
      released.push(...ids)
    }),
    record: vi.fn(async (p: BrainPassRecord) => {
      passes.push(p)
    }),
  }
  return { deps, marked, released, passes }
}

const tick = () => new Promise((r) => setTimeout(r, 1))

describe('runIntakePass', () => {
  it('claims up to the per-pass limit and never runs more than `concurrency` items at once', async () => {
    let running = 0
    let peak = 0
    const h = harness(50, async () => {
      running += 1
      peak = Math.max(peak, running)
      await tick()
      running -= 1
      return {}
    })
    const r = await runIntakePass(h.deps, { consumer: 'graph', concurrency: 4, limit: 40 })
    expect(h.deps.claim).toHaveBeenCalledWith(40)
    expect(peak).toBe(4)
    expect(r).toMatchObject({ claimed: 40, processed: 40, failed: 0, released: 0, stoppedBy: null })
    expect(h.marked).toHaveLength(40)
    expect(h.passes).toEqual([expect.objectContaining({ consumer: 'graph', claimed: 40, processed: 40, concurrency: 4, stoppedBy: null })])
  })

  it('stops when the payer’s AI budget cap is reached: that item and the unstarted ones stay queued, not failed', async () => {
    const h = harness(10, async (it) => {
      await tick()
      if (it.id === 'i2') throw new Error('extract failed', { cause: new LlmDailyCapError({ capUsd: 1, spentUsd: 1 }) })
      return {}
    })
    const r = await runIntakePass(h.deps, { consumer: 'graph', concurrency: 1, limit: 10 })
    expect(r.stoppedBy).toBe('budget')
    expect(h.marked.every((m) => m.ok)).toBe(true)
    expect(h.marked.map((m) => m.id)).toEqual(['i0', 'i1'])
    expect(h.released.sort()).toEqual(['i2', 'i3', 'i4', 'i5', 'i6', 'i7', 'i8', 'i9'])
    expect(r).toMatchObject({ processed: 2, failed: 0, released: 8 })
    expect(h.passes[0]).toMatchObject({ stoppedBy: 'budget', released: 8 })
  })

  it('stops once the pass’s own spend cap is spent', async () => {
    const h = harness(10, async () => ({ costUsd: 0.2 }))
    const r = await runIntakePass(h.deps, { consumer: 'wiki', concurrency: 1, limit: 10, spendCapUsd: 0.5 })
    expect(r).toMatchObject({ processed: 3, released: 7, stoppedBy: 'budget' })
  })

  it('stops once the pass’s model-call cap is spent', async () => {
    const h = harness(10, async () => ({ calls: 5 }))
    const r = await runIntakePass(h.deps, { consumer: 'graph', concurrency: 1, limit: 10, maxCalls: 12 })
    expect(r).toMatchObject({ processed: 3, released: 7, stoppedBy: 'budget' })
  })

  it('a rate-limited provider (HTTP 429) stops the pass; in-flight items finish, the rest stay queued unmarked', async () => {
    const h = harness(12, async (it) => {
      await tick()
      if (it.id === 'i1') throw new LlmHttpError(429, 'rate limited')
      await tick()
      return {}
    })
    const r = await runIntakePass(h.deps, { consumer: 'graph', concurrency: 4, limit: 12 })
    expect(r.stoppedBy).toBe('rate_limited')
    expect(h.marked.every((m) => m.ok)).toBe(true)
    expect(h.marked.map((m) => m.id).sort()).toEqual(['i0', 'i2', 'i3'])
    expect(h.released).toContain('i1')
    expect(new Set([...h.marked.map((m) => m.id), ...h.released]).size).toBe(12)
    expect(r).toMatchObject({ claimed: 12, processed: 3, failed: 0, released: 9 })
  })

  it('an ordinary failure marks its item failed and stops starting new ones', async () => {
    const h = harness(6, async (it) => {
      if (it.id === 'i1') throw new Error('bad extraction')
      return {}
    })
    const r = await runIntakePass(h.deps, { consumer: 'graph', concurrency: 1, limit: 6 })
    expect(h.marked).toEqual([{ id: 'i0', ok: true }, { id: 'i1', ok: false, retry: false }])
    expect(r).toMatchObject({ processed: 1, failed: 1, released: 4, stoppedBy: 'failure' })
  })

  // Owner, 2026-12-10 ("limit retries"): only a transport failure is tried again; a model reply that
  // failed validation or ran out of budget would fail the same way and be paid for again.
  it('marks only a transient failure for retry', async () => {
    expect(isTransientFailure(new LlmHttpError(502, 'embedding provider is unavailable'))).toBe(true)
    expect(isTransientFailure(new Error('wrapped', { cause: new LlmHttpError(503, 'down') }))).toBe(true)
    expect(isTransientFailure(new LlmTimeoutError(60_000))).toBe(true)
    expect(isTransientFailure(new LlmHttpError(400, 'bad request'))).toBe(false)
    expect(isTransientFailure(new Error('Company graph extraction: the model returned no content'))).toBe(false)
    const h = harness(1, async () => {
      throw new LlmHttpError(502, 'down')
    })
    await runIntakePass(h.deps, { consumer: 'graph', concurrency: 1, limit: 1 })
    expect(h.marked).toEqual([{ id: 'i0', ok: false, retry: true }])
  })

  it('records an empty pass without claiming more', async () => {
    const h = harness(0, async () => ({}))
    const r = await runIntakePass(h.deps, { consumer: 'graph', concurrency: 4, limit: 40 })
    expect(r).toMatchObject({ claimed: 0, processed: 0, stoppedBy: null })
  })
})

describe('passStopOf', () => {
  it('classifies by error type and status, through the cause chain; anything else is an ordinary failure', () => {
    expect(passStopOf(new LlmDailyCapError({ capUsd: 1, spentUsd: 2 }))).toBe('budget')
    expect(passStopOf(new Error('wrapped', { cause: new LlmHttpError(429, 'slow down') }))).toBe('rate_limited')
    expect(passStopOf(new LlmHttpError(500, 'boom'))).toBeNull()
    expect(passStopOf(new Error('429 in text only'))).toBeNull()
  })
})

describe('brain intake knobs', () => {
  it('default to 4 at a time and 40 per pass; a set value must be a positive integer', () => {
    expect(brainIntakeConcurrency({})).toBe(4)
    expect(brainItemsPerPass({})).toBe(40)
    expect(brainIntakeConcurrency({ BRAIN_INTAKE_CONCURRENCY: '2' })).toBe(2)
    expect(brainItemsPerPass({ BRAIN_INTAKE_ITEMS_PER_PASS: '100' })).toBe(100)
    for (const bad of ['0', '-1', '2.5', 'four']) {
      expect(() => brainIntakeConcurrency({ BRAIN_INTAKE_CONCURRENCY: bad })).toThrow(`BRAIN_INTAKE_CONCURRENCY must be a positive integer, got: ${bad}`)
      expect(() => brainItemsPerPass({ BRAIN_INTAKE_ITEMS_PER_PASS: bad })).toThrow(`BRAIN_INTAKE_ITEMS_PER_PASS must be a positive integer, got: ${bad}`)
    }
  })

  it('concurrency must leave the background pool a connection: each worker holds one across its model calls', () => {
    expect(brainIntakeConcurrency({ DB_BACKGROUND_POOL_MAX: '5' })).toBe(4)
    expect(() => brainIntakeConcurrency({ DB_BACKGROUND_POOL_MAX: '3' })).toThrow(
      'BRAIN_INTAKE_CONCURRENCY (4) must be below DB_BACKGROUND_POOL_MAX (3)',
    )
    expect(brainIntakeConcurrency({ DB_BACKGROUND_POOL_MAX: '3', BRAIN_INTAKE_CONCURRENCY: '2' })).toBe(2)
  })
})

describe('runIntakePass — each item under its cause', () => {
  it('compiles an item under the trace whose change reported it (as its open work), and one without a cause as the pass itself runs (the brain lane: outside any trace)', async () => {
    const reply = '3f2e1d0c-9b8a-4765-8432-10fedcba9876'
    const seen: Record<string, { trace?: string; open: number }> = {}
    const queue: BrainQueueItem[] = [{ ...item(1), causeTraceId: reply }, { ...item(2), causeTraceId: null }]
    const deps: IntakePassDeps = {
      claim: async (limit) => queue.splice(0, limit),
      process: async (it) => {
        const trace = getCurrentTraceGroupId()
        seen[it.id] = { trace, open: trace ? openTraceWork(trace) : 0 }
        return {}
      },
      mark: async () => true,
      release: async () => undefined,
      record: async () => undefined,
    }
    // Even when the pass runs inside another trace, a caused item runs under its own cause.
    await runWithTrace('11111111-2222-4333-8444-555555555555', () => runIntakePass(deps, { consumer: 'graph', concurrency: 1, limit: 10 }))
    expect(seen.i1).toEqual({ trace: reply, open: 1 })
    expect(seen.i2?.trace).toBe('11111111-2222-4333-8444-555555555555')
    expect(openTraceWork(reply)).toBe(0)
  })
})
