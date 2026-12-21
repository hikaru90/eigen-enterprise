import { beforeEach, describe, expect, it } from 'vitest'

/**
 * Settings → AI usage (f869112e): the owner and admins read the company's usage
 * (settings.ai_usage_overview); a member reads their own (settings.my_ai_usage with breakdown).
 */
import { _aiUsageDeps, load } from './+page.server'

const role: { value: 'owner' | 'admin' | 'member' | null } = { value: 'member' }
_aiUsageDeps.role = async () => role.value

const overview = { from: null, to: null, billing: null, totals: {}, products: [], people: [], models: [], days: [] }
const log = { at: '2026-12-21T09:00:00.000Z', userId: 'u1', name: 'Mia', task: 'assistant.turn', costUsd: 0.01 }
let calls: Array<{ tool: string; input: unknown }> = []
beforeEach(() => {
  calls = []
  _aiUsageDeps.run = async (_person, tool, input) => {
    calls.push({ tool, input })
    if (tool === 'settings.ai_calls' || tool === 'settings.my_ai_calls') return { calls: [log] }
    return tool === 'settings.my_ai_usage' ? { breakdown: overview } : overview
  }
})
const event = (period?: string) =>
  ({ parent: async () => ({}), locals: { user: { id: 'u1' } }, url: new URL(`http://x/settings/ai-usage${period ? `?period=${period}` : ''}`) }) as never

describe('settings/ai-usage load', () => {
  it('a member sees their own usage, through settings.my_ai_usage', async () => {
    role.value = 'member'
    const data = await load(event('all'))
    expect(calls).toEqual([
      { tool: 'settings.my_ai_usage', input: { breakdown: true } },
      { tool: 'settings.my_ai_calls', input: { limit: 100 } },
    ])
    expect(data).toMatchObject({ scope: 'mine', overview, calls: [log] })
  })
  it('an admin sees the company overview', async () => {
    role.value = 'admin'
    const data = await load(event('all'))
    expect(calls).toEqual([
      { tool: 'settings.ai_usage_overview', input: {} },
      { tool: 'settings.ai_calls', input: { limit: 100 } },
    ])
    expect(data).toMatchObject({ scope: 'company', overview, calls: [log] })
  })
  it('the call log covers the period’s whole UTC days', async () => {
    role.value = 'admin'
    await load(event('7'))
    const logRead = calls.find((c) => c.tool === 'settings.ai_calls')
    expect(logRead?.input).toMatchObject({ since: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T00:00:00Z$/), limit: 100 })
  })
})
