import { beforeEach, describe, expect, it, vi } from 'vitest'

// The builder streams: its model calls run after the request gave its database handle back.
const db = vi.hoisted(() => ({ handle: undefined as string | undefined, as: [] as string[] }))
vi.mock('$lib/server/db', () => ({
  appDbAsyncLocal: { getStore: () => db.handle },
  withDbUser: vi.fn(async (userId: string, fn: () => Promise<unknown>) => {
    db.as.push(userId)
    db.handle = `as ${userId}`
    try {
      return await fn()
    } finally {
      db.handle = undefined
    }
  }),
}))
const needsDb = () => {
  if (!db.handle) throw new Error('getDb() was called outside an active request (missing app DB context)')
}
vi.mock('$lib/server/llm/company-provider', () => ({ onCompanyProvider: (fn: () => unknown) => fn() }))
vi.mock('$lib/server/llm/llm-client', () => ({
  llmChatCompletionStream: async () => (needsDb(), 'text'),
  chatCompletionText: (x: string) => x,
}))
vi.mock('$lib/server/decisions/decide', () => ({ decide: async () => (needsDb(), { outcome: 'decided', choice: 'text' }) }))
vi.mock('../service', () => ({ emailPlatform: () => ({}) }))
vi.mock('./live', () => ({ mailDesign: () => ({}) }))

import { liveOwlAiDeps } from './ai-live'

beforeEach(() => {
  db.handle = undefined
  db.as = []
})

describe('the builder’s AI after its request has ended', () => {
  it('runs each model call with a handle of its own, as the person who asked', async () => {
    await expect(liveOwlAiDeps.write({ userId: 'u1', messages: [], task: 'email.owl_copy', onDelta: () => {} })).resolves.toBe('text')
    await expect(liveOwlAiDeps.pick({ id: 'x' } as never, {}, 'u1')).resolves.toBe('text')
    expect(db.as).toEqual(['u1', 'u1'])
  })

  it('holds only a few connections at a time, the rest wait and all finish', async () => {
    let now = 0
    let most = 0
    const { withDbUser } = await import('$lib/server/db')
    vi.mocked(withDbUser).mockImplementation((async (_u: string, fn: () => Promise<unknown>) => {
      most = Math.max(most, ++now)
      await new Promise((r) => setTimeout(r, 60))
      db.handle = 'x'
      const out = fn()
      db.handle = undefined
      now--
      return out
    }) as never)
    // Started one after the other, all held at once: vitest answers the real module to imports of a mock in the same tick.
    const all = await Promise.all(
      Array.from({ length: 12 }, async (_, i) => {
        await new Promise((r) => setTimeout(r, i * 3))
        return liveOwlAiDeps.pick({ id: 'x' } as never, {}, 'u1')
      }),
    )
    expect(all).toHaveLength(12)
    expect(most).toBeLessThanOrEqual(4)
  })

  it('stays on the request’s handle while there is one', async () => {
    db.handle = 'request'
    await liveOwlAiDeps.pick({ id: 'x' } as never, {}, 'u1')
    expect(db.as).toEqual([])
  })
})
