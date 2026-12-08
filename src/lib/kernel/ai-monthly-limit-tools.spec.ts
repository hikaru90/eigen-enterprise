import type { ToolContext } from './types'
import { describe, expect, it } from 'vitest'
import { createAiMonthlyLimitTools, KERNEL_AI_MONTHLY_LIMIT_TOOL_NAMES } from './ai-monthly-limit-tools'

const ctx: ToolContext = { principal: { id: 'u-admin', kind: 'human', roles: ['admin', 'member'] }, requestId: 'r1' }

function setup(spentEur: number | null) {
  let limitEur: number | null = null
  const sets: unknown[] = []
  const tools = createAiMonthlyLimitTools({
    port: {
      read: async () => ({ limitEur, budgetRequired: false, spentEur, resetsAt: '2027-01-01T00:00:00.000Z' }),
      setLimitEur: async (value, actor) => {
        sets.push([value, actor])
        limitEur = value
      },
    },
  })
  return { tools, sets, set: tools.find((t) => t.name.endsWith('_set'))! }
}

describe('settings.ai_monthly_limit_*', () => {
  it('are admin tools; setting always waits for a person', () => {
    const { tools, set } = setup(0)
    expect(tools.map((t) => t.name)).toEqual([...KERNEL_AI_MONTHLY_LIMIT_TOOL_NAMES])
    for (const t of tools) expect(t.permission.roles).toEqual(['admin'])
    expect(set.approvalAlways).toBe(true)
  })

  it('sets and removes the limit', async () => {
    const { set, sets } = setup(3.5)
    expect(await set.handler(ctx, { limit_eur: 20 })).toMatchObject({ limitEur: 20, spentEur: 3.5 })
    expect(await set.handler(ctx, { limit_eur: null })).toMatchObject({ limitEur: null })
    expect(sets).toEqual([[20, 'u-admin'], [null, 'u-admin']])
  })

  it('refuses a limit that could not be counted, and malformed amounts', async () => {
    const { set, sets } = setup(null)
    await expect(set.handler(ctx, { limit_eur: 20 })).rejects.toMatchObject({ code: 'invalid_input' })
    for (const limit_eur of [0, -1, 1.234]) expect(set.inputSchema.safeParse({ limit_eur }).success).toBe(false)
    expect(set.inputSchema.safeParse({ limit_eur: 19.99 }).success).toBe(true)
    expect(sets).toEqual([])
  })
})
