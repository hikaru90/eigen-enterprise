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
  const released: string[] = []
  const d: Deps = {
    db: {} as never,
    store: {} as never,
    payerOf: async () => 'u1',
    embedContent: async () => [1],
    embedLabel: async () => [1],
    extract: async () => ({ entities: [], relations: [] }),
    same: () => async () => ({ choice: 'different', confidence: 0.97, decisionId: 'd' }),
    seal: async () => 's',
    projection: { upsertContent: vi.fn(async () => {}), removeContent: vi.fn(async () => {}), mergeEntity: async () => {} },
    next: async () => items,
    mark: async (i, r) => {
      marks.push([i.id, r.ok])
      return true
    },
    release: async (ids) => {
      released.push(...ids)
    },
    record: vi.fn(async () => {}),
    ...over,
  }
  return { d, marks, released }
}

describe('runGraphCompilerPass', () => {
  it('compiles, removes deleted items and marks each processed', async () => {
    const { d, marks } = deps([item('a'), item('b', { deleted: true })])
    const r = await runGraphCompilerPass(d)
    expect(r).toMatchObject({ compiled: 1, removed: 1, failed: 0, calls: 2 })
    expect(marks.sort()).toEqual([
      ['a', true],
      ['b', true],
    ])
    expect(d.projection.removeContent).toHaveBeenCalledWith('c-old')
    expect(d.record).toHaveBeenCalledWith(expect.objectContaining({ consumer: 'graph', claimed: 2, processed: 2, concurrency: 4 }))
  })

  it('claims BRAIN_INTAKE_ITEMS_PER_PASS (40) and compiles four at a time by default', async () => {
    let running = 0
    let peak = 0
    const items = Array.from({ length: 40 }, (_, i) => item(`i${i}`))
    const next = vi.fn(async (limit: number) => items.slice(0, limit))
    const extract = async () => {
      running += 1
      peak = Math.max(peak, running)
      await new Promise((r) => setTimeout(r, 1))
      running -= 1
      return { entities: [], relations: [] }
    }
    const { d, marks } = deps(items, { next, extract })
    const r = await runGraphCompilerPass(d)
    expect(next).toHaveBeenCalledWith(40)
    expect(peak).toBe(4)
    expect(r).toMatchObject({ compiled: 40, failed: 0, released: 0, stoppedBy: null })
    expect(marks).toHaveLength(40)
  })

  it('a rate-limited provider stops the pass and leaves its items queued, not failed', async () => {
    const { LlmHttpError } = await import('$lib/server/llm/errors')
    const extract = vi.fn(async () => {
      throw new LlmHttpError(429, 'Too Many Requests')
    })
    const { d, marks, released } = deps([item('a'), item('b'), item('c')], { extract })
    const r = await runGraphCompilerPass(d, { concurrency: 1 })
    expect(r).toMatchObject({ failed: 0, released: 3, stoppedBy: 'rate_limited' })
    expect(marks).toEqual([])
    expect(released).toEqual(['a', 'b', 'c'])
  })

  it('stops before the next item once the tick’s model-call budget is spent', async () => {
    const { d, marks, released } = deps([item('a'), item('b'), item('c')])
    const r = await runGraphCompilerPass(d, { maxCalls: 2, concurrency: 1 })
    expect(r).toMatchObject({ compiled: 1, released: 2, stoppedBy: 'budget' })
    expect(marks).toEqual([['a', true]])
    expect(released).toEqual(['b', 'c'])
  })

  it('the first failure marks the item failed and ends the pass', async () => {
    const extract = vi.fn(async () => {
      throw new Error('off-catalog kind')
    })
    const { d, marks } = deps([item('a'), item('b')], { extract })
    const r = await runGraphCompilerPass(d, { concurrency: 1 })
    expect(r).toMatchObject({ failed: 1, compiled: 0, released: 1, stoppedBy: 'failure' })
    expect(marks).toEqual([['a', false]])
  })

  // Live, 2026-12-04: 78 messages failed for good because their author was an AI co-worker or had
  // been removed since. Only human members are people entities; anyone else gets no person link.
  it('an entity hint naming someone who is no human member (now) links no person, and the item compiles', async () => {
    const store = { memberById: async () => null } as never
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    const { d, marks } = deps([item('a', { entityHints: { userIds: ['ghost'] } })], { store })
    await runGraphCompilerPass(d)
    expect(marks).toEqual([['a', true]])
    expect(d.projection.upsertContent).toHaveBeenCalledWith(expect.objectContaining({ entities: [] }))
    info.mockRestore()
  })

  // CRM groundwork (plan/phase-crm.md C0): a module's structured addresses (a mail's From/To) key people.
  it('structured address hints: a known address links its entity, an unknown named one keys a new person, a bare unknown one links no one', async () => {
    const known = { id: 'e-known', kind: 'person' as const, canonicalKey: 'k', label: 'Known', memberUserId: null }
    const created = { id: 'e-jane', kind: 'person' as const, canonicalKey: 'jane doe', label: 'Jane Doe', memberUserId: null }
    const claims: Array<[string, string, string, string]> = []
    const store = {
      memberByEmail: async () => null,
      entityByIdentifier: async (_k: string, v: string) => (v === 'known@acme.com' ? known : null),
      claimIdentifier: async (entityId: string, kind: string, value: string, source: string) => {
        claims.push([entityId, kind, value, source])
        return { holderId: entityId, attached: true }
      },
      addAlias: async () => {},
      log: async () => {},
      entityByKey: async () => null,
      entityByAlias: async () => null,
      membersWithoutEntity: async () => [],
      nearestMemberEntities: async () => [],
      nearestEntities: async () => [],
      createEntity: async () => created,
    } as never
    const addresses = [{ address: 'Known@Acme.com' }, { address: 'jane@acme.com', name: 'Jane Doe' }, { address: 'news@shop.example' }]
    const { d, marks } = deps([item('a', { entityHints: { addresses } })], { store })
    await runGraphCompilerPass(d)
    expect(marks).toEqual([['a', true]])
    expect(claims).toEqual([['e-jane', 'email', 'jane@acme.com', 'intake']])
    const entities = (d.projection.upsertContent as ReturnType<typeof vi.fn>).mock.calls[0]![0].entities.map((e: { id: string }) => e.id)
    expect(entities.sort()).toEqual(['e-jane', 'e-known'])
  })
})
