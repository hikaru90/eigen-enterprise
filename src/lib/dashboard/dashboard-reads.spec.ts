import { describe, expect, it, vi } from 'vitest'
import type { Dashboard } from '$lib/server/overview/dashboard'
import { brainShown, DashboardReads, greetingAt, PersonReads } from './dashboard-reads.svelte'

const dashboard = (memory: boolean, hidden: string[] = []) =>
  ({
    overview: { modules: [{ id: 'memory', active: memory }], actions: [], approvals: [] },
    sections: { hidden, order: [] },
    ready: { glance: null, lightning: null, patterns: null, greetings: [], at: { part: 'morning', day: '2026-12-21' } },
  }) as unknown as Dashboard

const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })

describe("the dashboard's own reads", () => {
  it('the greeting is written for the part of the day and the day on the local clock', () => {
    expect(greetingAt(new Date(2026, 11, 21, 9, 30))).toEqual({ part: 'morning', day: '2026-12-21' })
    expect(greetingAt(new Date(2026, 0, 2, 12, 0))).toEqual({ part: 'afternoon', day: '2026-01-02' })
    expect(greetingAt(new Date(2026, 11, 21, 18, 0))).toEqual({ part: 'evening', day: '2026-12-21' })
  })

  it("the brain's tile shows while Memory is on and the person did not hide it", () => {
    expect(brainShown(dashboard(true))).toBe(true)
    expect(brainShown(dashboard(false))).toBe(false)
    expect(brainShown(dashboard(true, ['brain']))).toBe(false)
  })

  it('the idle prefetch (models: false) reads nothing that may run a model', async () => {
    const fetch = vi.fn(async () => reply({}))
    const reads = new DashboardReads({ fetch: fetch as never, now: () => 0 })
    reads.warm(dashboard(true), { greeting: true, at: { part: 'morning', day: '2026-12-21' }, models: false })
    const urls = (fetch.mock.calls as unknown as Array<[string]>).map(([url]) => url)
    expect(urls).toEqual(['/api/memory/company-projects'])
  })

  it('warms what the dashboard will show, and only that', async () => {
    const fetch = vi.fn(async () => reply({}))
    const reads = new DashboardReads({ fetch: fetch as never, now: () => 0 })
    reads.warm(dashboard(false), { greeting: false, at: { part: 'morning', day: '2026-12-21' } })
    expect(fetch).not.toHaveBeenCalled()
    reads.warm(dashboard(true), { greeting: true, at: { part: 'morning', day: '2026-12-21' } })
    const urls = (fetch.mock.calls as unknown as Array<[string]>).map(([url]) => url).sort()
    expect(urls).toEqual([
      '/api/dashboard/greeting?part=morning&day=2026-12-21',
      '/api/memory/company-projects',
      '/api/memory/lightning',
      '/api/memory/patterns',
    ])
  })

  it('what came with the dashboard is kept and not read again; a newer answer is never put back', async () => {
    const fetch = vi.fn(async () => reply({}))
    const reads = new DashboardReads({ fetch: fetch as never, now: () => 0 })
    const at = { part: 'morning', day: '2026-12-21' } as const
    const ready = { glance: { projects: [] }, lightning: { state: 'clear' as const }, patterns: null, greetings: [{ ...at, line: 'Calm.', writtenAt: 'x' }], at }
    reads.lightning.keep({ state: 'limit' })
    reads.warm({ ...dashboard(true), ready }, { greeting: true, at })
    expect(reads.lightning.value).toEqual({ state: 'limit' })
    expect(reads.greeting(at).value).toMatchObject({ status: 'written', line: 'Calm.' })
    // Only what the AI has yet to write is asked for.
    expect((fetch.mock.calls as unknown as Array<[string]>).map(([url]) => url)).toEqual(['/api/memory/patterns'])
  })

  it('one greeting read per part of the day; the same part is the same read', () => {
    const reads = new DashboardReads({ fetch: vi.fn() as never, now: () => 0 })
    const morning = reads.greeting({ part: 'morning', day: '2026-12-21' })
    expect(reads.greeting({ part: 'morning', day: '2026-12-21' })).toBe(morning)
    expect(reads.greeting({ part: 'afternoon', day: '2026-12-21' })).not.toBe(morning)
  })

  it('another person signed in on the tab starts afresh', () => {
    const person = new PersonReads()
    const mine = person.of('u1')
    expect(person.of('u1')).toBe(mine)
    expect(person.of('u2')).not.toBe(mine)
  })
})
