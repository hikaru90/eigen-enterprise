import type { RecapDeps, RecapFacts, RecapMember } from './types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InMemoryRecapStore } from './memory-store'
import { runDueRecaps, runRecapFor } from './run'

const ANNA: RecapMember = { id: 'u-anna', name: 'Anna', roles: ['member'] }
const BEN: RecapMember = { id: 'u-ben', name: 'Ben', roles: ['admin', 'member'] }

/** 08:30 in Berlin on 3 Dec 2026. */
const MORNING = new Date('2026-12-03T07:30:00Z')

type Fixture = {
  d: RecapDeps
  store: InMemoryRecapStore
  clock: { now: Date }
  writes: Array<{ memberId: string; locale: string; facts: RecapFacts }>
  pushes: Array<{ memberId: string; payload: { title: string; body: string; url: string; tag: string } }>
  events: Array<Record<string, unknown>>
  unread: { n: number }
}

function fixture(over: Partial<RecapDeps> = {}): Fixture {
  const store = new InMemoryRecapStore()
  const clock = { now: MORNING }
  const writes: Fixture['writes'] = []
  const pushes: Fixture['pushes'] = []
  const events: Fixture['events'] = []
  const unread = { n: 2 }
  const d: RecapDeps = {
    now: () => clock.now,
    store,
    members: async () => [ANNA, BEN],
    memberTimeZone: async () => 'Europe/Berlin',
    locale: async (id) => (id === ANNA.id ? 'de' : 'en'),
    // Only Messages is on: the facts are its unread conversations.
    active: async (id) => id === 'messages',
    read: async <T,>(_m: RecapMember, tool: string): Promise<T> => {
      if (tool !== 'messages.list_channels') throw new Error(`unexpected read ${tool}`)
      return { conversations: unread.n > 0 ? [{ id: 'c1', title: '#general', unread: unread.n }] : [] } as T
    },
    write: async ({ memberId, locale, facts }) => {
      writes.push({ memberId, locale, facts })
      return locale === 'de' ? 'Du hast 2 ungelesene Nachrichten in #general.' : 'You have 2 unread messages in #general.'
    },
    push: async (memberId, payload) => {
      pushes.push({ memberId, payload })
      return 'sent'
    },
    emit: async (payload) => {
      events.push(payload)
    },
    ...over,
  }
  return { d, store, clock, writes, pushes, events, unread }
}

let errSpy: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => errSpy.mockRestore())

describe('runRecapFor', () => {
  it('in the member’s morning: facts by code, one written text in their language, stored, pushed', async () => {
    const f = fixture()
    const out = await runRecapFor(f.d, ANNA, { force: false })
    expect(out).toEqual({ status: 'sent', day: '2026-12-03', text: 'Du hast 2 ungelesene Nachrichten in #general.', push: 'sent' })
    expect(f.writes).toHaveLength(1)
    expect(f.writes[0]).toMatchObject({ memberId: 'u-anna', locale: 'de' })
    expect(f.writes[0].facts.messages).toEqual({ unread: 2, conversations: [{ title: '#general', unread: 2 }] })
    // The first recap looks back 24 hours.
    expect(f.writes[0].facts.window).toEqual({ from: '2026-12-02T07:30:00.000Z', to: '2026-12-03T07:30:00.000Z' })
    expect(f.pushes).toEqual([
      {
        memberId: 'u-anna',
        payload: { title: 'Dein Tagesrückblick', body: 'Du hast 2 ungelesene Nachrichten in #general.', url: '/?section=recap', tag: 'recap-2026-12-03' },
      },
    ])
    expect(await f.store.ofDay('u-anna', '2026-12-03')).toMatchObject({ status: 'sent', body: 'Du hast 2 ungelesene Nachrichten in #general.' })
    expect(f.events).toEqual([
      { memberId: 'u-anna', day: '2026-12-03', status: 'sent', push: 'sent', windowStart: '2026-12-02T07:30:00.000Z', windowEnd: '2026-12-03T07:30:00.000Z' },
    ])
  })

  it('once per member per local day: a second run that day sends nothing', async () => {
    const f = fixture()
    await runRecapFor(f.d, ANNA, { force: false })
    f.clock.now = new Date('2026-12-03T09:00:00Z')
    expect(await runRecapFor(f.d, ANNA, { force: false })).toEqual({ status: 'already', day: '2026-12-03' })
    expect(f.writes).toHaveLength(1)
    expect(f.pushes).toHaveLength(1)
  })

  it('the next recap covers the time since the last one', async () => {
    const f = fixture()
    await runRecapFor(f.d, ANNA, { force: false })
    f.clock.now = new Date('2026-12-04T07:10:00Z')
    await runRecapFor(f.d, ANNA, { force: false })
    expect(f.writes[1].facts.window).toEqual({ from: '2026-12-03T07:30:00.000Z', to: '2026-12-04T07:10:00.000Z' })
  })

  it('nothing happened: no model call, nothing sent, the day recorded (not retried)', async () => {
    const f = fixture()
    f.unread.n = 0
    expect(await runRecapFor(f.d, ANNA, { force: false })).toEqual({ status: 'empty', day: '2026-12-03' })
    expect(f.writes).toHaveLength(0)
    expect(f.pushes).toHaveLength(0)
    expect(await f.store.ofDay('u-anna', '2026-12-03')).toMatchObject({ status: 'empty', body: null })
    expect(await runRecapFor(f.d, ANNA, { force: false })).toEqual({ status: 'already', day: '2026-12-03' })
  })

  it('outside the morning it waits; run now (force) does not wait for the morning', async () => {
    const f = fixture()
    f.clock.now = new Date('2026-12-03T05:00:00Z') // 06:00 in Berlin
    expect(await runRecapFor(f.d, ANNA, { force: false })).toEqual({ status: 'not_due' })
    expect((await runRecapFor(f.d, ANNA, { force: true })).status).toBe('sent')
  })

  it('a member who switched it off gets none', async () => {
    const f = fixture()
    await f.store.setMemberEnabled('u-anna', false)
    expect(await runRecapFor(f.d, ANNA, { force: true })).toEqual({ status: 'off' })
    expect(f.writes).toHaveLength(0)
  })

  it('their own time zone first, else the company’s; none at all: no recap, and it says so', async () => {
    const f = fixture({ memberTimeZone: async () => null })
    expect(await runRecapFor(f.d, ANNA, { force: true })).toEqual({ status: 'no_time_zone' })
    await f.store.setCompanyTimeZone('America/New_York')
    // 07:30 UTC is 02:30 in New York: not yet.
    expect(await runRecapFor(f.d, ANNA, { force: false })).toEqual({ status: 'not_due' })
    f.clock.now = new Date('2026-12-03T13:30:00Z')
    expect(await runRecapFor(f.d, ANNA, { force: false })).toMatchObject({ status: 'sent', day: '2026-12-03' })
  })

  it('no device: still on the bell (stored as sent), the push reports no_device', async () => {
    const f = fixture({ push: async () => 'no_device' })
    expect(await runRecapFor(f.d, ANNA, { force: false })).toMatchObject({ status: 'sent', push: 'no_device' })
  })

  it('a push that fails leaves the recap sent (it is on the bell) and reports the failure', async () => {
    const f = fixture({
      push: async () => {
        throw new Error('push service 500')
      },
    })
    expect(await runRecapFor(f.d, ANNA, { force: false })).toMatchObject({ status: 'sent', push: 'failed' })
    expect(errSpy).toHaveBeenCalled()
  })

  it('the writer fails: recorded as failed, thrown, and tried again on a later tick of the day (up to 3 times)', async () => {
    let fail = true
    const f = fixture({
      write: async () => {
        if (fail) throw new Error('gateway down')
        return 'You have 2 unread messages in #general.'
      },
    })
    await expect(runRecapFor(f.d, ANNA, { force: false })).rejects.toThrow('gateway down')
    expect(await f.store.ofDay('u-anna', '2026-12-03')).toMatchObject({ status: 'failed', error: 'gateway down', attempts: 1 })
    await expect(runRecapFor(f.d, ANNA, { force: false })).rejects.toThrow('gateway down')
    await expect(runRecapFor(f.d, ANNA, { force: false })).rejects.toThrow('gateway down')
    fail = false
    expect(await runRecapFor(f.d, ANNA, { force: false })).toEqual({ status: 'already', day: '2026-12-03' })
  })

  it('two ticks at once: one claims, the other sends nothing', async () => {
    const f = fixture()
    const [a, b] = await Promise.all([runRecapFor(f.d, ANNA, { force: false }), runRecapFor(f.d, ANNA, { force: false })])
    expect([a.status, b.status].sort()).toEqual(['already', 'sent'])
    expect(f.pushes).toHaveLength(1)
  })
})

describe('runDueRecaps', () => {
  it('every member in their morning; one member’s failure does not stop the others', async () => {
    const f = fixture({
      write: async ({ memberId }) => {
        if (memberId === ANNA.id) throw new Error('gateway down')
        return 'You have 2 unread messages in #general.'
      },
    })
    const out = await runDueRecaps(f.d)
    expect(out).toEqual({ members: 2, sent: 1, empty: 0, failed: 1, skipped: 0 })
    expect(f.pushes.map((p) => p.memberId)).toEqual(['u-ben'])
    expect(errSpy).toHaveBeenCalled()
  })

  it('outside the morning nobody is asked anything', async () => {
    const f = fixture()
    f.clock.now = new Date('2026-12-03T15:00:00Z')
    expect(await runDueRecaps(f.d)).toEqual({ members: 2, sent: 0, empty: 0, failed: 0, skipped: 2 })
    expect(f.writes).toHaveLength(0)
  })
})
