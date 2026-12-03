import { describe, expect, it, vi } from 'vitest'
import type { BrainQueueItem } from '$lib/server/brain/intake/types'

vi.mock('./store', () => ({
  compiledVersion: vi.fn(async () => null),
  removeContent: vi.fn(async () => 'c-old'),
  writeContent: vi.fn(async () => 'c1'),
}))

const { runGraphCompilerPass } = await import('./compiler')
type Deps = Parameters<typeof runGraphCompilerPass>[0]

const item = (id: string, over: Partial<BrainQueueItem> = {}): BrainQueueItem => ({
  id,
  deleted: false,
  sourceModule: 'memory',
  sourceKind: 'document',
  sourceId: id,
  version: 1,
  ownerUserId: 'u1',
  audience: { kind: 'company' },
  title: 't',
  text: 'x',
  occurredAt: new Date(),
  ref: '/r',
  ...over,
})

function deps(items: BrainQueueItem[], over: Partial<Deps> = {}) {
  const marks: Array<[string, boolean]> = []
  const d: Deps = {
    db: {} as never,
    store: {} as never,
    payerOf: async () => 'u1',
    embedContent: async () => [1],
    embedLabel: async () => [1],
    extract: async () => ({ entities: [], relations: [] }),
    same: () => async () => ({ choice: 'different', decisionId: 'd' }),
    seal: async () => 's',
    projection: { upsertContent: vi.fn(async () => {}), removeContent: vi.fn(async () => {}), mergeEntity: async () => {} },
    next: async () => items,
    mark: async (i, r) => {
      marks.push([i.id, r.ok])
      return true
    },
    ...over,
  }
  return { d, marks }
}

describe('runGraphCompilerPass', () => {
  it('compiles, removes deleted items and marks each processed', async () => {
    const { d, marks } = deps([item('a'), item('b', { deleted: true })])
    const r = await runGraphCompilerPass(d)
    expect(r).toMatchObject({ compiled: 1, removed: 1, failed: 0, calls: 2 })
    expect(marks).toEqual([
      ['a', true],
      ['b', true],
    ])
    expect(d.projection.removeContent).toHaveBeenCalledWith('c-old')
  })

  it('stops before the next item once the tick’s model-call budget is spent', async () => {
    const { d, marks } = deps([item('a'), item('b'), item('c')])
    const r = await runGraphCompilerPass(d, { maxCalls: 2 })
    expect(r).toMatchObject({ compiled: 1, stoppedByBudget: true })
    expect(marks).toEqual([['a', true]])
  })

  it('the first failure marks the item failed and ends the pass', async () => {
    const extract = vi.fn(async () => {
      throw new Error('off-catalog kind')
    })
    const { d, marks } = deps([item('a'), item('b')], { extract })
    const r = await runGraphCompilerPass(d)
    expect(r).toMatchObject({ failed: 1, compiled: 0 })
    expect(marks).toEqual([['a', false]])
  })

  it('an entity hint naming a non-member fails loud', async () => {
    const store = { memberById: async () => null } as never
    const { d, marks } = deps([item('a', { entityHints: { userIds: ['ghost'] } })], { store })
    await runGraphCompilerPass(d)
    expect(marks).toEqual([['a', false]])
  })
})
