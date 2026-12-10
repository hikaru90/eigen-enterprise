import { describe, expect, it, vi } from 'vitest'
import type { BrainQueueItem } from '$lib/server/brain/intake/types'
import { runWikiPass, type WikiPassDeps } from './worker'

/** The wiki's pass on the job-queue tick (plan/phase-brain-wiki.md W3): spend cap, fail fast, every item marked. */
describe('runWikiPass', () => {
  const q = (id: string, over: Partial<BrainQueueItem> = {}): BrainQueueItem => ({
    id,
    deleted: false,
    sourceModule: 'memory',
    sourceKind: 'document',
    sourceId: id,
    version: 1,
    ownerUserId: 'u',
    audience: { kind: 'company' },
    title: id,
    text: '',
    occurredAt: new Date(),
    ref: '/x',
    ...over,
  })

  function deps(items: BrainQueueItem[], compile: WikiPassDeps['compile']): WikiPassDeps & { marked: unknown[] } {
    const marked: unknown[] = []
    return {
      marked,
      next: vi.fn(async () => items),
      compile,
      mark: vi.fn(async (id, version, result) => {
        marked.push([id, version, result])
        return true
      }),
      syncPeople: vi.fn(async () => ({ written: [], removed: [] })),
      embedPages: vi.fn(async () => 0),
      release: vi.fn(async () => {}),
      record: vi.fn(async () => {}),
    }
  }

  it('compiles and marks every item; a non-company item is marked processed as a no-op', async () => {
    const d = deps([q('a'), q('b', { audience: { kind: 'owner' } })], async (it) => (it.audience.kind === 'company' ? { pages: ['company'], removed: [], costUsd: 0.01 } : { pages: [], removed: [], costUsd: 0, skipped: 'not-company' }))
    expect(await runWikiPass(d, { limit: 10, spendCapUsd: 1 })).toEqual({ compiled: 2, failed: 0, spentUsd: 0.01, capped: false, released: 0, stoppedBy: null })
    expect(d.marked).toEqual([['a', 1, { ok: true }], ['b', 1, { ok: true }]])
    expect(d.syncPeople).toHaveBeenCalledOnce()
    expect(d.embedPages).toHaveBeenCalledOnce()
  })

  it('embeds changed pages after the items, also when the pass failed early; an embedding failure does not fail the pass', async () => {
    const d = deps([q('a')], async () => {
      throw new Error('provider down')
    })
    d.embedPages = vi.fn(async () => {
      throw new Error('embeddings down')
    })
    expect(await runWikiPass(d, { limit: 10, spendCapUsd: 1 })).toEqual({ compiled: 0, failed: 1, spentUsd: 0, capped: false, released: 0, stoppedBy: 'failure' })
    expect(d.embedPages).toHaveBeenCalledOnce()
  })

  it('stops when the spend cap is reached; the rest stays queued for a later tick', async () => {
    const d = deps([q('a'), q('b'), q('c')], async () => ({ pages: ['company'], removed: [], costUsd: 0.6 }))
    expect(await runWikiPass(d, { limit: 10, spendCapUsd: 1 })).toEqual({ compiled: 2, failed: 0, spentUsd: 1.2, capped: true, released: 1, stoppedBy: 'budget' })
    expect(d.release).toHaveBeenCalledWith(['c'])
    expect(d.marked).toHaveLength(2)
  })

  it('the first failure marks the item failed and ends the pass', async () => {
    const d = deps([q('a'), q('b')], async () => {
      throw new Error('provider down')
    })
    expect(await runWikiPass(d, { limit: 10, spendCapUsd: 1 })).toEqual({ compiled: 0, failed: 1, spentUsd: 0, capped: false, released: 1, stoppedBy: 'failure' })
    expect(d.marked).toEqual([['a', 1, { ok: false, error: 'provider down', retry: false }]])
  })

  it('the payer’s AI cap stops the pass with the item still queued, not failed', async () => {
    const { LlmDailyCapError } = await import('$lib/server/llm/errors')
    const d = deps([q('a'), q('b')], async () => {
      throw new LlmDailyCapError({ capUsd: 2, spentUsd: 2 })
    })
    expect(await runWikiPass(d, { limit: 10, spendCapUsd: 1 })).toEqual({ compiled: 0, failed: 0, spentUsd: 0, capped: true, released: 2, stoppedBy: 'budget' })
    expect(d.marked).toEqual([])
    expect(d.release).toHaveBeenCalledWith(['a', 'b'])
  })
})
