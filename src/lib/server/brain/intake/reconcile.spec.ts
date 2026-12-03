import { describe, expect, it } from 'vitest'
import { canonicalAudience, planReconcile, type DesiredSource } from './reconcile'
import type { BrainSourceState } from './store'

const src = (over: Partial<DesiredSource> = {}): DesiredSource => ({
  sourceId: 'a',
  contentVersion: 100,
  audience: { kind: 'company' },
  ownerUserId: 'u1',
  ...over,
})
const held = (over: Partial<BrainSourceState> = {}): BrainSourceState => ({
  version: 100,
  deleted: false,
  audience: { kind: 'company' },
  ownerUserId: 'u1',
  ...over,
})

/** The reconcile diff (plan/phase-brain-wiki.md W1): monotonic versions even for audience-only changes. */
describe('planReconcile', () => {
  it('a new source is an upsert at its content version', () => {
    expect(planReconcile(new Map(), [src()])).toEqual({ upserts: [{ source: src(), version: 100 }], deletes: [] })
  })

  it('nothing changed → nothing to report', () => {
    expect(planReconcile(new Map([['a', held()]]), [src()])).toEqual({ upserts: [], deletes: [] })
  })

  it('a content change is an upsert at the new content version', () => {
    expect(planReconcile(new Map([['a', held()]]), [src({ contentVersion: 200 })]).upserts).toEqual([{ source: src({ contentVersion: 200 }), version: 200 }])
  })

  it('an audience-only change (narrowing company → owner) is an upsert at stored + 1', () => {
    const narrowed = src({ audience: { kind: 'owner' } })
    expect(planReconcile(new Map([['a', held()]]), [narrowed]).upserts).toEqual([{ source: narrowed, version: 101 }])
  })

  it('members compare as sets; an owner change counts', () => {
    const stored = new Map([['a', held({ audience: { kind: 'members', userIds: ['u2', 'u1'] } })]])
    expect(planReconcile(stored, [src({ audience: { kind: 'members', userIds: ['u1', 'u2', 'u2'] } })]).upserts).toEqual([])
    expect(planReconcile(stored, [src({ audience: { kind: 'members', userIds: ['u1', 'u2'] }, ownerUserId: 'u9' })]).upserts).toHaveLength(1)
  })

  it('a gone source is a delete at stored + 1; a tombstone is left alone', () => {
    const stored = new Map([
      ['a', held()],
      ['b', held({ deleted: true, version: 7 })],
    ])
    expect(planReconcile(stored, [])).toEqual({ upserts: [], deletes: [{ sourceId: 'a', version: 101 }] })
  })

  it('a source back after a tombstone (restored from the trash) revives above the tombstone', () => {
    const stored = new Map([['a', held({ deleted: true, version: 150 })]])
    expect(planReconcile(stored, [src({ contentVersion: 100 })]).upserts).toEqual([{ source: src(), version: 151 }])
  })

  it('canonicalAudience sorts and dedupes members', () => {
    expect(canonicalAudience({ kind: 'members', userIds: ['b', 'a', 'b'] })).toEqual({ kind: 'members', userIds: ['a', 'b'] })
  })
})
