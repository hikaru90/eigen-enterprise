import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PatternsContractError } from './contract'
import { brainPatternsWritten, clearBrainPatternsInFlight, getBrainPatterns, type BrainPatternsDeps } from './service'

const NOW = new Date('2026-12-03T10:00:00Z')

function deps(over: Partial<BrainPatternsDeps> = {}): BrainPatternsDeps & { saved: unknown[] } {
  const store = new Map<string, unknown>()
  const saved: unknown[] = []
  return {
    saved,
    loadDigest: vi.fn(async (u, d) => (store.get(`${u}:${d}`) as never) ?? null),
    saveDigest: vi.fn(async (u, d, v) => {
      saved.push(v)
      if (!store.has(`${u}:${d}`)) store.set(`${u}:${d}`, v)
    }),
    loadRows: vi.fn(async () => [
      { id: 't1', category: 'task', createdAt: new Date('2026-12-02T09:00:00Z'), communityIds: ['c1'], summary: 'Studio walls' },
      { id: 't2', category: 'note', createdAt: new Date('2026-12-01T09:00:00Z'), communityIds: [], summary: 'Studio light' },
    ]),
    loadOverlays: vi.fn(async () => [{ id: 'c1', name: 'Studio' }]),
    loadThreadActivity: vi.fn(async () => []),
    judge: vi.fn(async () => ({
      insight: 'Lately, you keep returning to the studio.',
      patterns: [{ title: 'Studio rebuild', distillation: 'Walls and light.', thoughtIds: ['t1', 't2', 'ghost'] }],
    })),
    loadMentions: vi.fn(async () => [
      { thoughtId: 't1', entityId: 'e1', label: 'Studio', type: 'place' },
      { thoughtId: 't2', entityId: 'e2', label: 'Lamp', type: 'thing' },
    ]),
    loadRelations: vi.fn(async () => [{ sourceId: 'e1', targetId: 'e2', predicate: 'contains' }]),
    ...over,
  }
}

describe('getBrainPatterns', () => {
  beforeEach(() => clearBrainPatternsInFlight())

  it('runs one judge call, binds ids to the catalog, attaches the graph slice and stores the day', async () => {
    const d = deps()
    const view = await getBrainPatterns('u1', d, NOW)
    expect(view.status).toBe('ok')
    if (view.status !== 'ok') return
    expect(view.day).toBe('2026-12-03')
    expect(view.patterns[0].thoughtIds).toEqual(['t1', 't2'])
    expect(view.patterns[0].graph.nodes.map((n) => n.id)).toEqual(['e1', 'e2'])
    expect(view.patterns[0].graph.edges).toHaveLength(1)
    expect(view.thoughtPreviews).toEqual([
      { id: 't1', summary: 'Studio walls' },
      { id: 't2', summary: 'Studio light' },
    ])
    const input = (d.judge as ReturnType<typeof vi.fn>).mock.calls[0][1]
    expect(input.communityActivity).toEqual([{ name: 'Studio', recentThoughtCount: 1 }])
    expect(d.saved).toHaveLength(1)
  })

  it('reads the stored digest without a call on the second read', async () => {
    const d = deps()
    await getBrainPatterns('u1', d, NOW)
    await getBrainPatterns('u1', d, NOW)
    expect(d.judge).toHaveBeenCalledTimes(1)
  })

  it('shares one run between concurrent readers', async () => {
    const d = deps()
    await Promise.all([getBrainPatterns('u1', d, NOW), getBrainPatterns('u1', d, NOW)])
    expect(d.judge).toHaveBeenCalledTimes(1)
  })

  it('is empty without a call when nothing readable was captured', async () => {
    const d = deps({ loadRows: vi.fn(async () => []) })
    await expect(getBrainPatterns('u1', d, NOW)).resolves.toEqual({ status: 'empty', day: '2026-12-03', windowDays: 21 })
    expect(d.judge).not.toHaveBeenCalled()
    expect(d.saved).toHaveLength(0)
  })

  it('fails loud on a contract breach and stores nothing', async () => {
    const d = deps({ judge: vi.fn(async () => ({ patterns: [] })) })
    await expect(getBrainPatterns('u1', d, NOW)).rejects.toThrow(PatternsContractError)
    expect(d.saved).toHaveLength(0)
  })
})

describe('brainPatternsWritten (what the dashboard brings along)', () => {
  beforeEach(() => clearBrainPatternsInFlight())

  it('never asks the judge: null until the day is written, then the stored digest', async () => {
    const d = deps()
    await expect(brainPatternsWritten('u1', d, NOW)).resolves.toBeNull()
    expect(d.judge).not.toHaveBeenCalled()
    const view = await getBrainPatterns('u1', d, NOW)
    await expect(brainPatternsWritten('u1', d, NOW)).resolves.toEqual(view)
  })

  it('says empty when nothing readable was captured, like the full read', async () => {
    const d = deps({ loadRows: vi.fn(async () => []) })
    await expect(brainPatternsWritten('u1', d, NOW)).resolves.toEqual(await getBrainPatterns('u1', d, NOW))
  })
})
