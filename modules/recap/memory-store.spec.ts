import { describe, expect, it } from 'vitest'
import { InMemoryRecapStore } from './memory-store'

describe('InMemoryRecapStore.forgetMember', () => {
  it('drops the member’s switch and recaps only, and is idempotent', async () => {
    const store = new InMemoryRecapStore()
    const at = new Date('2026-12-03T07:30:00Z')
    const claim = (memberId: string, day: string) =>
      store.claim({ memberId, day, timeZone: 'UTC', windowStart: at, windowEnd: at, at })
    await store.setMemberEnabled('a', false, at)
    await store.setMemberEnabled('b', true, at)
    await claim('a', '2026-12-03')
    await claim('a', '2026-12-04')
    await claim('b', '2026-12-03')
    expect(await store.forgetMember('a')).toEqual({ settings: 1, deliveries: 2 })
    expect(store.rows.map((r) => r.memberId)).toEqual(['b'])
    expect(await store.memberChoices(['a', 'b'])).toEqual(new Map([['b', true]]))
    expect(await store.forgetMember('a')).toEqual({ settings: 0, deliveries: 0 })
  })
})
