import type { ToolContext } from './types'
import { describe, expect, it } from 'vitest'
import { createAiReplyBudgetTools, KERNEL_AI_REPLY_BUDGET_TOOL_NAMES } from './ai-reply-budget-tools'

const ctx: ToolContext = { principal: { id: 'u-admin', kind: 'human', roles: ['admin', 'member'] }, requestId: 'r1' }

function setup() {
  let amount = 0.05
  const sets: unknown[] = []
  const tools = createAiReplyBudgetTools({
    port: {
      read: async () => ({ amount, currency: 'EUR', maxSteps: 12 }),
      setAmount: async (value, actor) => {
        sets.push([value, actor])
        amount = value
      },
    },
  })
  return { tools, sets, get: tools.find((t) => t.name.endsWith('_get'))!, set: tools.find((t) => t.name.endsWith('_set'))! }
}

describe('settings.ai_reply_budget_*', () => {
  it('are admin tools; setting always waits for a person (the brain must not raise its own ceiling)', () => {
    const { tools, set } = setup()
    expect(tools.map((t) => t.name)).toEqual([...KERNEL_AI_REPLY_BUDGET_TOOL_NAMES])
    for (const t of tools) expect(t.permission.roles).toEqual(['admin'])
    expect(set.approvalAlways).toBe(true)
  })

  it('reads the amount, its currency and the step limit; sets the amount', async () => {
    const { get, set, sets } = setup()
    expect(await get.handler(ctx, {})).toEqual({ amount: 0.05, currency: 'EUR', maxSteps: 12 })
    expect(await set.handler(ctx, { amount: 0.2 })).toEqual({ amount: 0.2, currency: 'EUR', maxSteps: 12 })
    expect(sets).toEqual([[0.2, 'u-admin']])
  })

  it('refuses no amount, a zero, a negative, more than two decimals and more than 100', () => {
    const { set } = setup()
    for (const input of [{}, { amount: null }, { amount: 0 }, { amount: -1 }, { amount: 0.055 }, { amount: 100.01 }]) {
      expect(set.inputSchema.safeParse(input).success).toBe(false)
    }
    expect(set.inputSchema.safeParse({ amount: 0.05 }).success).toBe(true)
  })
})
