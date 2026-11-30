import type { IslandBeforeNavigate, IslandNavigation } from '../../../contracts/official-module'
import { describe, expect, it, vi } from 'vitest'
import { createIslandNavigationHub } from './island-navigation'

const target = (path: string) => ({
  url: new URL(`https://os.test${path}`),
  params: {},
  route: { id: null },
})
const navigation = (type = 'link'): IslandNavigation => ({
  from: target('/m/hello'),
  to: target('/'),
  type,
  willUnload: false,
  complete: Promise.resolve(),
})
const cancellable = (type = 'link') => {
  const nav = { ...navigation(type), cancel: vi.fn() } satisfies IslandBeforeNavigate
  return nav
}

describe('island navigation hub (plan/phase-module-releases.md §13)', () => {
  it('fans one beforeNavigate out to every island once, and an island can cancel it', () => {
    const hub = createIslandNavigationHub({ current: () => target('/m/hello'), defer: () => {} })
    const a = vi.fn((nav: IslandBeforeNavigate) => nav.cancel())
    const b = vi.fn()
    hub.api.beforeNavigate(a)
    hub.api.beforeNavigate(b)
    const nav = cancellable()
    hub.before(nav)
    // A second page host hands the same navigation on: no island hears it twice.
    hub.before(nav)
    expect(a).toHaveBeenCalledTimes(1)
    expect(b).toHaveBeenCalledWith(nav)
    expect(nav.cancel).toHaveBeenCalledTimes(1)
  })

  it('reaches leave-the-page (beforeunload) navigations as well', () => {
    const hub = createIslandNavigationHub({ current: () => null, defer: () => {} })
    const cb = vi.fn((nav: IslandBeforeNavigate) => nav.cancel())
    hub.api.beforeNavigate(cb)
    const leave = cancellable('leave')
    hub.before(leave)
    expect(cb).toHaveBeenCalledWith(expect.objectContaining({ type: 'leave' }))
    expect(leave.cancel).toHaveBeenCalled()
  })

  it('drops a registration on its removal', () => {
    const hub = createIslandNavigationHub({ current: () => null, defer: () => {} })
    const cb = vi.fn()
    const off = hub.api.beforeNavigate(cb)
    off()
    hub.before(cancellable())
    expect(cb).not.toHaveBeenCalled()
  })

  it('delivers afterNavigate once the islands have settled, to islands hydrated while settling too', async () => {
    const deferred: (() => void)[] = []
    const hub = createIslandNavigationHub({ current: () => null, defer: (fn) => deferred.push(fn) })
    const order: string[] = []
    const early = vi.fn(() => order.push('early'))
    hub.api.afterNavigate(early)
    deferred.length = 0 // the enter call of `early` is not this test's business
    const late = vi.fn(() => order.push('late'))
    const nav = navigation()
    await hub.after(nav, async () => {
      order.push('settle')
      // A new island hydrates during the settle: it gets this navigation, no separate enter.
      hub.api.afterNavigate(late)
    })
    await hub.after(nav, async () => order.push('settle again'))
    expect(order).toEqual(['settle', 'early', 'late'])
    expect(deferred).toEqual([])
  })

  it('calls an afterNavigate registered outside a navigation once with the current page (enter)', () => {
    const deferred: (() => void)[] = []
    const hub = createIslandNavigationHub({
      current: () => target('/m/hello/guard'),
      defer: (fn) => deferred.push(fn),
    })
    const cb = vi.fn()
    hub.api.afterNavigate(cb)
    for (const fn of deferred) fn()
    expect(cb).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'enter', from: null, to: target('/m/hello/guard') }),
    )
    // Removed before the deferred call: nothing.
    const gone = vi.fn()
    hub.api.afterNavigate(gone)()
    for (const fn of deferred.splice(0)) fn()
    expect(gone).not.toHaveBeenCalled()
  })

  it('onNavigate awaits every island and runs their returned callbacks after', async () => {
    const hub = createIslandNavigationHub({ current: () => null, defer: () => {} })
    const after = vi.fn()
    hub.api.onNavigate(async () => after)
    hub.api.onNavigate(() => {})
    const nav = navigation()
    const done = await hub.on(nav)
    expect(after).not.toHaveBeenCalled()
    ;(done as () => void)()
    expect(after).toHaveBeenCalledTimes(1)
    expect(await hub.on(nav)).toBeUndefined()
  })
})
