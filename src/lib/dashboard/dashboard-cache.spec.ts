import { describe, expect, it, vi } from 'vitest'
import type { Dashboard } from '$lib/server/overview/dashboard'
import { DASHBOARD_FRESH_MS, DashboardCache } from './dashboard-cache.svelte'

const dash = (tag: string) => ({ tag }) as unknown as Dashboard

function setup() {
  let now = 1_000
  const answers: Array<(res: Response) => void> = []
  const fetch = vi.fn(
    () =>
      new Promise<Response>((resolve) => {
        answers.push(resolve)
      }),
  )
  const cache = new DashboardCache({ fetch: fetch as never, now: () => now, leaving: () => false })
  const answer = async (i: number, body: unknown, status = 200) => {
    answers[i](new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }))
    await new Promise((r) => setTimeout(r, 0))
  }
  return { cache, fetch, answer, tick: (ms: number) => (now += ms) }
}

describe('the dashboard cache', () => {
  it('a kept dashboard is shown again without a read while it is current', async () => {
    const { cache, fetch, tick } = setup()
    cache.seed('u1', dash('first'))
    tick(DASHBOARD_FRESH_MS - 1)
    await cache.ensure('u1')
    expect(fetch).not.toHaveBeenCalled()
    expect(cache.value).toEqual(dash('first'))
  })

  it('an older one stays on screen while it is read again in the background', async () => {
    const { cache, fetch, answer, tick } = setup()
    cache.seed('u1', dash('first'))
    tick(DASHBOARD_FRESH_MS)
    const read = cache.ensure('u1')
    expect(fetch).toHaveBeenCalledWith('/api/dashboard', expect.anything())
    expect(cache.value).toEqual(dash('first'))
    expect(cache.loading).toBe(true)
    await answer(0, { tag: 'second' })
    await read
    expect(cache.value).toEqual(dash('second'))
    expect(cache.loading).toBe(false)
  })

  it('visits and idle prefetches while a read runs join it instead of reading twice', async () => {
    const { cache, fetch, answer } = setup()
    const a = cache.ensure('u1')
    const b = cache.ensure('u1')
    expect(fetch).toHaveBeenCalledTimes(1)
    await answer(0, { tag: 'one' })
    await Promise.all([a, b])
    expect(cache.value).toEqual(dash('one'))
  })

  it('refresh reads now; an older, slower answer never overwrites the newer one', async () => {
    const { cache, fetch, answer } = setup()
    cache.seed('u1', dash('kept'))
    const before = cache.refresh('u1')
    const after = cache.refresh('u1')
    expect(fetch).toHaveBeenCalledTimes(2)
    await answer(1, { tag: 'after the action' })
    await after
    await answer(0, { tag: 'before the action' })
    await before
    expect(cache.value).toEqual(dash('after the action'))
    expect(cache.loading).toBe(false)
  })

  it('a failed read keeps what is kept and says why', async () => {
    const { cache, answer } = setup()
    cache.seed('u1', dash('kept'))
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const read = cache.refresh('u1')
    await answer(0, 'database down', 500)
    await read
    expect(cache.value).toEqual(dash('kept'))
    expect(cache.error).toContain('500')
    expect(cache.error).toContain('database down')
    errorSpy.mockRestore()
  })

  it('another person signed in on the tab never sees what was kept for the one before', async () => {
    const { cache, fetch } = setup()
    cache.seed('u1', dash('u1 only'))
    void cache.ensure('u2')
    expect(cache.value).toBeNull()
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(cache.stale('u1')).toBe(true)
  })

  it('a saved section layout is kept, so coming back shows it without a read', () => {
    const { cache, fetch } = setup()
    cache.seed('u1', { tag: 'first', sections: { hidden: [], order: [] } } as unknown as Dashboard)
    const saved = { hidden: [], order: [], widths: { brain: 'half' } } as never
    cache.keepSections(saved)
    expect(cache.value).toEqual({ tag: 'first', sections: saved })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('a read that started before the layout was saved does not bring the old layout back', async () => {
    const { cache, fetch, answer } = setup()
    const old = { hidden: [], order: [] }
    const saved = { hidden: ['calls'], order: [] }
    cache.seed('u1', { sections: old } as unknown as Dashboard)
    void cache.refresh('u1')
    cache.keepSections(saved as never)
    expect(fetch).toHaveBeenCalledTimes(2)
    await answer(0, { sections: old })
    expect(cache.value?.sections).toEqual(saved)
    await answer(1, { sections: saved })
    expect(cache.value?.sections).toEqual(saved)
    expect(cache.loading).toBe(false)
  })

  it('a read cut off by leaving the page is not logged as a failure; any other failed read is', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const cut = () => Promise.reject(new TypeError('Failed to fetch'))
    let leaving = false
    const cache = new DashboardCache({ fetch: cut as never, now: () => 1, leaving: () => leaving })
    await cache.refresh('u1')
    expect(log).toHaveBeenCalledOnce()
    leaving = true
    await cache.refresh('u1')
    expect(log).toHaveBeenCalledOnce()
    expect(cache.error).toBe('Failed to fetch')
    expect(cache.loading).toBe(false)
    log.mockRestore()
  })

  it('holds what it kept for this person only, however old (a visit then shows it at once)', async () => {
    const { cache, tick } = setup()
    expect(cache.holds('u1')).toBe(false)
    cache.seed('u1', dash('first'))
    tick(DASHBOARD_FRESH_MS * 10)
    expect(cache.holds('u1')).toBe(true)
    expect(cache.holds('u2')).toBe(false)
  })
})
