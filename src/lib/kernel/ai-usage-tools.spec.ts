import type { AiBilling } from '../ai-usage/billing'
import type { AiUsageOverview, AiUsageRow } from '../ai-usage/overview'
import type { AiCall, AiCallsFilter } from './ai-usage-tools'
import type { ToolContext } from './types'
import { describe, expect, it } from 'vitest'
import { createAiUsageTools, KERNEL_AI_USAGE_TOOL_NAMES, type AiUsagePort } from './ai-usage-tools'
import { InMemoryApprovalModeStore, InMemoryApprovalStore, ModeAwareApprovalPolicy } from './approvals'
import { InMemoryEventSink } from './events'
import { KernelRegistry } from './registry'

const ctx = (id: string, roles: ('admin' | 'member')[]): ToolContext => ({
  principal: { id, kind: 'human', roles },
  requestId: 'req-1',
})
const admin = ctx('u-admin', ['admin', 'member'])
const member = ctx('u-mia', ['member'])

const ROW: AiUsageRow = {
  userId: 'u-mia',
  name: 'Mia',
  kind: 'person',
  task: 'brain.retrieval_rerank',
  model: 'm/one',
  day: '2026-11-20',
  costUsd: 0.25,
  calls: 1,
  promptTokens: 10,
  completionTokens: 2,
  cachedTokens: 0,
  eigenInferenceUsd: 0.2,
}
const BILLING = { currency: 'EUR' as const, markup: 1.5, usdToEur: 0.9, rateDay: '2026-11-27' }

function makeRegistry(billing: AiBilling | null = null) {
  const reads: { from: string | null; to: string | null }[] = []
  const port: AiUsagePort = {
    rows: async (period) => {
      reads.push(period)
      return [ROW]
    },
    billing: async () => billing,
    calls: async () => [],
  }
  const registry = new KernelRegistry({
    eventSink: new InMemoryEventSink(),
    approvalPolicy: new ModeAwareApprovalPolicy(new Set(), new InMemoryApprovalModeStore('ask')),
    approvalStore: new InMemoryApprovalStore(),
  })
  for (const tool of createAiUsageTools({ port })) registry.register(tool)
  return { registry, reads }
}

describe('settings.ai_usage_overview', () => {
  it('the overview and the per-attempt call log are read tools for the owner and admins', () => {
    const tools = createAiUsageTools({ port: { rows: async () => [], billing: async () => null, calls: async () => [] } })
    expect(tools.map((t) => t.name)).toEqual([...KERNEL_AI_USAGE_TOOL_NAMES])
    expect(KERNEL_AI_USAGE_TOOL_NAMES).toEqual(['settings.ai_usage_overview', 'settings.ai_calls'])
    for (const tool of tools) expect(tool).toMatchObject({ auditClass: 'read', permission: { roles: ['admin'] } })
  })

  it('answers an admin without an approval, for the period asked (UTC dates) or all of it', async () => {
    const { registry, reads } = makeRegistry()
    const all = (await registry.execute('settings.ai_usage_overview', {}, admin)) as AiUsageOverview
    expect(all.totals).toMatchObject({ costUsd: 0.25, calls: 1 })
    expect(all.people).toEqual([expect.objectContaining({ name: 'Mia', kind: 'person' })])
    const some = (await registry.execute('settings.ai_usage_overview', { from: '2026-11-01', to: '2026-11-27' }, admin)) as AiUsageOverview
    expect(some).toMatchObject({ from: '2026-11-01', to: '2026-11-27' })
    expect(reads).toEqual([
      { from: null, to: null },
      { from: '2026-11-01', to: '2026-11-27' },
    ])
  })

  it('wish acdb941e: user_id narrows everything to one principal (an AI co-worker\'s usage), the same folds and period', async () => {
    const reads: { from: string | null; to: string | null }[] = []
    const CW: AiUsageRow = { ...ROW, userId: 'cw-ada', name: 'Ada', kind: 'coworker', costUsd: 1, calls: 3, promptTokens: 100, completionTokens: 20 }
    const registry = new KernelRegistry({
      eventSink: new InMemoryEventSink(),
      approvalPolicy: new ModeAwareApprovalPolicy(new Set(), new InMemoryApprovalModeStore('ask')),
      approvalStore: new InMemoryApprovalStore(),
    })
    for (const tool of createAiUsageTools({ port: { rows: async (p) => (reads.push(p), [ROW, CW]), billing: async () => null, calls: async () => [] } })) registry.register(tool)
    const out = (await registry.execute('settings.ai_usage_overview', { user_id: 'cw-ada', from: '2026-11-01', to: '2026-11-27' }, admin)) as AiUsageOverview
    expect(out.totals).toEqual({ costUsd: 1, calls: 3, promptTokens: 100, completionTokens: 20, cachedTokens: 0 })
    expect(out.people).toEqual([expect.objectContaining({ userId: 'cw-ada', kind: 'coworker' })])
    expect(reads).toEqual([{ from: '2026-11-01', to: '2026-11-27' }])
  })

  it('self-hosted or BYOK (no billing): USD as logged, nothing in EUR', async () => {
    const { registry } = makeRegistry(null)
    const out = (await registry.execute('settings.ai_usage_overview', {}, admin)) as AiUsageOverview
    expect(out.billing).toBeNull()
    expect(out.totals).toEqual({ costUsd: 0.25, calls: 1, promptTokens: 10, completionTokens: 2, cachedTokens: 0 })
  })

  it('hosted with eigenInference: also the provider USD and the € invoiced, naming the rate and its day', async () => {
    const { registry } = makeRegistry(BILLING)
    const out = (await registry.execute('settings.ai_usage_overview', {}, admin)) as AiUsageOverview
    expect(out.billing).toEqual(BILLING)
    expect(out.totals).toMatchObject({ costUsd: 0.25, providerUsd: 0.2, invoicedEur: 0.27 })
  })

  it('refuses a member before reading anything', async () => {
    const { registry, reads } = makeRegistry()
    await expect(registry.execute('settings.ai_usage_overview', {}, member)).rejects.toMatchObject({ code: 'permission_denied' })
    expect(reads).toEqual([])
  })

  it('refuses a date that is none, and a period that ends before it starts', async () => {
    const { registry, reads } = makeRegistry()
    for (const input of [{ from: 'yesterday' }, { from: '2026-02-30' }, { from: '2026-11-27', to: '2026-11-01' }, { days: 7 }]) {
      await expect(registry.execute('settings.ai_usage_overview', input, admin)).rejects.toMatchObject({ code: 'invalid_input' })
    }
    expect(reads).toEqual([])
  })
})

describe('settings.ai_calls', () => {
  const CALL: AiCall = {
    at: '2026-12-14T14:50:50.000Z',
    userId: 'u-mia',
    name: 'Mia',
    task: 'speech.stt',
    model: 'eigenInference',
    operation: 'llm.stt.error(attempt=1,model=mistral/voxtral-mini-transcribe-3-0)',
    attempt: 1,
    outcome: 'error',
    durationMs: 150_004,
    costUsd: 0,
    error: 'LLM STT request timed out after 150000ms',
    traceId: '0b9c6a52-3f1e-4c8e-9d2a-6f4b1e7c5a10',
    promptTokens: null,
    completionTokens: null,
    cachedTokens: null,
  }

  function callsRegistry() {
    const filters: AiCallsFilter[] = []
    const registry = new KernelRegistry({
      eventSink: new InMemoryEventSink(),
      approvalPolicy: new ModeAwareApprovalPolicy(new Set(), new InMemoryApprovalModeStore('ask')),
      approvalStore: new InMemoryApprovalStore(),
    })
    const port: AiUsagePort = { rows: async () => [], billing: async () => null, calls: async (f) => (filters.push(f), [CALL]) }
    for (const tool of createAiUsageTools({ port })) registry.register(tool)
    return { registry, filters }
  }

  it('answers an admin with the attempts, newest 50 by default, without an approval', async () => {
    const { registry, filters } = callsRegistry()
    expect(await registry.execute('settings.ai_calls', {}, admin)).toEqual({ calls: [CALL] })
    expect(filters).toEqual([{ since: null, until: null, task: null, outcome: null, userId: null, traceId: null, limit: 50 }])
  })

  it('passes the filters through: period, task, outcome, principal, trace (one question), limit', async () => {
    const { registry, filters } = callsRegistry()
    await registry.execute(
      'settings.ai_calls',
      {
        since: '2026-12-14T14:00:00Z',
        until: '2026-12-14T15:00:00Z',
        task: 'speech.stt',
        outcome: 'error',
        user_id: 'u-mia',
        trace_id: CALL.traceId,
        limit: 200,
      },
      admin,
    )
    expect(filters).toEqual([
      {
        since: '2026-12-14T14:00:00Z',
        until: '2026-12-14T15:00:00Z',
        task: 'speech.stt',
        outcome: 'error',
        userId: 'u-mia',
        traceId: CALL.traceId,
        limit: 200,
      },
    ])
  })

  it('each call carries its trace and its tokens (null when not recorded), and the output passes its declared schema', async () => {
    const tokened: AiCall = { ...CALL, outcome: 'ok', error: null, promptTokens: 1200, completionTokens: 80, cachedTokens: 1024 }
    const registry = new KernelRegistry({
      eventSink: new InMemoryEventSink(),
      approvalPolicy: new ModeAwareApprovalPolicy(new Set(), new InMemoryApprovalModeStore('ask')),
      approvalStore: new InMemoryApprovalStore(),
    })
    const port: AiUsagePort = { rows: async () => [], billing: async () => null, calls: async () => [tokened, { ...CALL, traceId: null }] }
    for (const tool of createAiUsageTools({ port })) registry.register(tool)
    const out = (await registry.execute('settings.ai_calls', {}, admin)) as { calls: AiCall[] }
    expect(out.calls.map((c) => [c.traceId, c.promptTokens, c.completionTokens, c.cachedTokens])).toEqual([
      [CALL.traceId, 1200, 80, 1024],
      [null, null, null, null],
    ])
  })

  it('refuses a member before reading anything', async () => {
    const { registry, filters } = callsRegistry()
    await expect(registry.execute('settings.ai_calls', {}, member)).rejects.toMatchObject({ code: 'permission_denied' })
    expect(filters).toEqual([])
  })

  it('refuses a moment that is none, an outcome outside the set, a trace id that is no uuid, a limit over 200 and a period that ends before it starts', async () => {
    const { registry, filters } = callsRegistry()
    for (const input of [
      { since: 'an hour ago' },
      { outcome: 'slow' },
      { limit: 201 },
      { limit: 0 },
      { trace_id: 'question-7' },
      { since: '2026-12-14T15:00:00Z', until: '2026-12-14T14:00:00Z' },
    ]) {
      await expect(registry.execute('settings.ai_calls', input, admin)).rejects.toMatchObject({ code: 'invalid_input' })
    }
    expect(filters).toEqual([])
  })
})
