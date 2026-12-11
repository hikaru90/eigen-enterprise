import { describe, expect, it } from 'vitest'
import { recapInbox } from './inbox'
import { InMemoryRecapStore } from './memory-store'

const NOW = new Date('2026-12-10T09:00:00Z')

async function storeWith(rows: Array<{ day: string; status: 'sent' | 'empty'; at: string; body: string | null }>) {
  const store = new InMemoryRecapStore()
  for (const r of rows) {
    const at = new Date(r.at)
    const claim = await store.claim({ memberId: 'u-anna', day: r.day, timeZone: 'Europe/Berlin', windowStart: at, windowEnd: at, at })
    await store.finish(claim!.id, { status: r.status, body: r.body }, at)
  }
  return store
}

describe('recapInbox (the bell’s recap item)', () => {
  it('the newest sent recap of the last 7 days, its text as the detail, in the member’s language', async () => {
    const store = await storeWith([
      { day: '2026-12-08', status: 'sent', at: '2026-12-08T07:00:00Z', body: 'Older.' },
      { day: '2026-12-09', status: 'sent', at: '2026-12-09T07:00:00Z', body: 'Du hast 2 ungelesene Nachrichten.' },
      { day: '2026-12-10', status: 'empty', at: '2026-12-10T07:00:00Z', body: null },
    ])
    const inbox = recapInbox({ store, now: () => NOW, locale: async () => 'de' })
    expect(await inbox.itemsFor('u-anna')).toEqual([
      {
        key: 'recap:recap-2',
        kind: 'recap',
        title: 'Dein Tagesrückblick',
        detail: 'Du hast 2 ungelesene Nachrichten.',
        href: '/?section=recap',
        at: '2026-12-09T07:00:00.000Z',
      },
    ])
  })

  it('nothing older than 7 days, nothing for someone without a recap', async () => {
    const store = await storeWith([{ day: '2026-12-01', status: 'sent', at: '2026-12-01T07:00:00Z', body: 'Old.' }])
    const inbox = recapInbox({ store, now: () => NOW, locale: async () => 'en' })
    expect(await inbox.itemsFor('u-anna')).toEqual([])
    expect(await inbox.itemsFor('u-ben')).toEqual([])
  })
})
