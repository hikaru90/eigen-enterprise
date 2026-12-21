import { describe, expect, it, vi } from 'vitest'

vi.mock('$lib/server/activity/trace-cost', () => ({ readTraceCostLive: vi.fn(), readTraceCallRows: vi.fn() }))
vi.mock('$lib/server/ai-usage/billing-env', () => ({ aiBillingFromEnv: () => null }))

import type { AiBilling } from '$lib/ai-usage/billing'
import { freshTrace } from '$lib/server/activity/trace-context'
import type { TraceCallRow } from '$lib/server/activity/trace-cost'
import type { DurableConversationRow } from './conversation-index'
import type { AssistantMessage } from './pi-durable'
import {
  createQuestionBudget,
  finalStepAnswer,
  finalStepNote,
  QUESTION_MAX_STEPS,
  questionEndOf,
  questionSpent,
  type QuestionBudgetDeps,
} from './question-budget'

const BRAIN = 'orchestrator'

const row = (over: Partial<DurableConversationRow> = {}): DurableConversationRow => ({
  id: 1,
  conversationKey: `${BRAIN}:s1`,
  agentId: BRAIN,
  llmUserId: 'alice',
  task: 'assistant.turn',
  piConversationId: '7',
  providerSessionId: 'p7',
  runPrincipalId: null,
  runTools: null,
  userTitle: null,
  aiTitle: null,
  createdAt: new Date(0),
  updatedAt: new Date(0),
  ...over,
})

const call = (over: Partial<TraceCallRow> = {}): TraceCallRow => ({
  tool: null,
  task: 'assistant.turn',
  provider: 'endpoint',
  totalCostUsd: '0.010000',
  baseCostUsd: '0.008000',
  promptTokens: 1000,
  completionTokens: 50,
  ...over,
})

const billing: AiBilling = { currency: 'EUR', markup: 2, usdToEur: 0.9, rateDay: '2026-12-15' }

function budget(over: Partial<QuestionBudgetDeps> = {}) {
  const traceRows = vi.fn(async (): Promise<TraceCallRow[]> => [])
  const deps: QuestionBudgetDeps = {
    agentId: BRAIN,
    limit: async () => 0.05,
    billing: async () => null,
    traceRows,
    ...over,
  }
  return { budget: createQuestionBudget(deps), traceRows: deps.traceRows as typeof traceRows }
}

describe('questionSpent (the reply cost line’s amount)', () => {
  it('without billing: the USD the gateway logged, every model call of the trace', () => {
    expect(questionSpent([call(), call({ tool: 'brain.search', totalCostUsd: '0.020000' })], null)).toBeCloseTo(0.03, 8)
  })
  it('with billing: the invoiced EUR of the eigenInference calls', () => {
    const rows = [call({ provider: 'platform', baseCostUsd: '0.010000' }), call({ provider: 'platform', baseCostUsd: '0.005000' })]
    expect(questionSpent(rows, billing)).toBeCloseTo(0.015 * 2 * 0.9, 8)
  })
})

describe('createQuestionBudget', () => {
  it('a step below both limits goes on', async () => {
    const { budget: b } = budget({ traceRows: async () => [call({ totalCostUsd: '0.049000' })] })
    expect(await b.beforeStep(row(), freshTrace())).toBeNull()
  })

  it('once the question cost reaches the limit, the next step is the last — with the amounts in the overview’s currency', async () => {
    const { budget: b } = budget({ traceRows: async () => [call({ totalCostUsd: '0.030000' }), call({ totalCostUsd: '0.020000' })] })
    const final = await b.beforeStep(row(), freshTrace())
    expect(final?.reason).toBe('cost')
    expect(final?.note).toContain('$0.05')
    expect(final?.note).toContain('Do not call any tool now')
  })

  it('counts in EUR where this server invoices eigenInference', async () => {
    const { budget: b } = budget({
      billing: async () => billing,
      // €0.054 invoiced: 0.03 provider USD × 2 × 0.9.
      traceRows: async () => [call({ provider: 'platform', baseCostUsd: '0.030000' })],
    })
    const final = await b.beforeStep(row(), freshTrace())
    expect(final?.reason).toBe('cost')
    expect(final?.note).toContain('€0.05')
  })

  it(`the ${QUESTION_MAX_STEPS}th step of one question is its last; another question starts fresh`, async () => {
    const { budget: b } = budget()
    const question = freshTrace()
    for (let i = 1; i < QUESTION_MAX_STEPS; i++) expect(await b.beforeStep(row(), question)).toBeNull()
    const last = await b.beforeStep(row(), question)
    expect(last).toEqual({ reason: 'steps', note: finalStepNote('steps') })
    // A "continue" is a new question (a new trace): a fresh budget.
    expect(await b.beforeStep(row(), freshTrace())).toBeNull()
  })

  it('steps are counted per question even when the trace is captured again (same counter)', async () => {
    const { budget: b } = budget()
    const question = freshTrace()
    for (let i = 1; i < QUESTION_MAX_STEPS; i++) await b.beforeStep(row(), { groupId: question.groupId, counter: question.counter })
    expect((await b.beforeStep(row(), { ...question }))?.reason).toBe('steps')
  })

  it('the last step marks its question as ended at the budget, on the trace — the chat offers Continue by it (wish 8571682b)', async () => {
    const { budget: b } = budget()
    const question = freshTrace()
    for (let i = 1; i < QUESTION_MAX_STEPS; i++) await b.beforeStep(row(), question)
    expect(questionEndOf(question)).toBeNull()
    await b.beforeStep(row(), question)
    // Read through any capture of the same trace (the chat captures it after the turn).
    expect(questionEndOf({ ...question })).toBe('steps')

    const { budget: costly } = budget({ traceRows: async () => [call({ totalCostUsd: '0.060000' })] })
    const expensive = freshTrace()
    await costly.beforeStep(row(), expensive)
    expect(questionEndOf(expensive)).toBe('cost')
    // A question within its budget is not marked.
    const fine = freshTrace()
    await b.beforeStep(row(), fine)
    expect(questionEndOf(fine)).toBeNull()
  })

  it('co-workers and background runs are no question: never counted, never read', async () => {
    const { budget: b, traceRows } = budget({ traceRows: vi.fn(async () => [call({ totalCostUsd: '9.000000' })]) })
    expect(await b.beforeStep(row({ agentId: 'coworker-1' }), freshTrace())).toBeNull()
    expect(await b.beforeStep(row({ runPrincipalId: 'alice', runTools: [] }), freshTrace())).toBeNull()
    expect(traceRows).not.toHaveBeenCalled()
  })

  it('a broken stored amount fails loud', async () => {
    const { budget: b } = budget({ limit: async () => 0 })
    await expect(b.beforeStep(row(), freshTrace())).rejects.toThrow('positive amount')
  })
})

describe('finalStepAnswer', () => {
  const message = (content: AssistantMessage['content'], stopReason: AssistantMessage['stopReason']): AssistantMessage => ({
    role: 'assistant',
    content,
    api: 'ee-gateway',
    provider: 'ee-gateway',
    model: 'orchestrator',
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    stopReason,
    timestamp: 0,
  })

  it('drops a tool call the model returned anyway: the question ends here', () => {
    const out = finalStepAnswer(
      message([{ type: 'text', text: 'Here is what I have.' }, { type: 'toolCall', id: 'c1', name: 'ee', arguments: {} }], 'toolUse'),
    )
    expect(out.content).toEqual([{ type: 'text', text: 'Here is what I have.' }])
    expect(out.stopReason).toBe('stop')
  })

  it('an answer without tool calls is left as it is', () => {
    const m = message([{ type: 'text', text: 'Done.' }], 'stop')
    expect(finalStepAnswer(m)).toBe(m)
  })
})
