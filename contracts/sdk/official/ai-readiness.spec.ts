import type { OfficialModuleContext } from './module'
import { describe, expect, it } from 'vitest'
import { aiReadinessOf, type WithAiReadiness } from './ai-readiness'
import { memoryAiReadiness } from './test-kernel'

const ctxWith = (host?: WithAiReadiness['aiReadiness']) => ({ moduleId: 'support', ...(host ? { aiReadiness: host } : {}) }) as unknown as OfficialModuleContext

describe('aiReadinessOf(ctx) (coreApi 1.11.0)', () => {
  it('answers ready when every asked slot resolves, else names each problem', async () => {
    const host = memoryAiReadiness({ decision: 'Your endpoint lists no decision model.' })
    expect(await aiReadinessOf(ctxWith(host)).check(['chat', 'embedding'])).toEqual({ ready: true, problems: [] })
    expect(await aiReadinessOf(ctxWith(host)).check(['decision', 'chat'])).toEqual({
      ready: false,
      problems: [{ slot: 'decision', message: 'Your endpoint lists no decision model.' }],
    })
    expect(host.checked).toEqual([['chat', 'embedding'], ['decision', 'chat']])
  })

  it('fails loud without a host, on no slots and on an unknown slot', async () => {
    expect(() => aiReadinessOf(ctxWith())).toThrow(/no AI readiness service/)
    const r = aiReadinessOf(ctxWith(memoryAiReadiness()))
    await expect(r.check([])).rejects.toThrow(/at least one slot/)
    await expect(r.check(['vision' as never])).rejects.toThrow(/unknown slot/)
  })
})
