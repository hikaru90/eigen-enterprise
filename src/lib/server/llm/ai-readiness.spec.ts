import { describe, expect, it, vi } from 'vitest'
import { aiReadiness } from './ai-readiness'
import { LlmNotConfiguredError } from './errors'
import type { ModelSlot } from './model-pool'

describe('aiReadiness (ctx.aiReadiness for modules)', () => {
  it('ready when every slot resolves; each slot is resolved once, in order', async () => {
    const resolve = vi.fn(async (_slot: ModelSlot) => ({}))
    expect(await aiReadiness(['decision', 'chat', 'embedding'], { resolve })).toEqual({ ready: true, problems: [] })
    expect(resolve.mock.calls.map((c) => c[0])).toEqual(['decision', 'chat', 'embedding'])
  })

  it('a configuration gap is that slot’s problem with the core’s sentence; the other slots still resolve', async () => {
    const resolve = async (slot: ModelSlot) => {
      if (slot === 'decision') throw new LlmNotConfiguredError('Your endpoint lists no model for the decision model.')
      return {}
    }
    expect(await aiReadiness(['chat', 'decision', 'embedding'], { resolve })).toEqual({
      ready: false,
      problems: [{ slot: 'decision', message: 'Your endpoint lists no model for the decision model.' }],
    })
  })

  it('anything that is no configuration gap is thrown, never reported as not ready', async () => {
    const resolve = async () => {
      throw new Error('database down')
    }
    await expect(aiReadiness(['chat'], { resolve })).rejects.toThrow('database down')
  })
})
