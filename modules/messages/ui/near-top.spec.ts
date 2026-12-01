import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nearTop } from './near-top'

type Cb = (entries: { isIntersecting: boolean }[]) => void
let observers: { cb: Cb; opts: IntersectionObserverInit; disconnected: boolean }[] = []

beforeEach(() => {
  observers = []
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      o: (typeof observers)[number]
      constructor(cb: Cb, opts: IntersectionObserverInit) {
        this.o = { cb, opts, disconnected: false }
        observers.push(this.o)
      }
      observe() {}
      disconnect() {
        this.o.disconnected = true
      }
    },
  )
})
afterEach(() => vi.unstubAllGlobals())

const flush = () => new Promise((r) => setTimeout(r, 0))
const node = {} as HTMLElement

describe('nearTop', () => {
  it('loads when the sentinel comes into view, with a top margin on the log as root', async () => {
    const load = vi.fn(async () => false)
    const root = {} as HTMLElement
    nearTop(node, { root, load })
    expect(observers[0].opts).toMatchObject({ root, rootMargin: '200px 0px 0px 0px' })
    observers[0].cb([{ isIntersecting: false }])
    await flush()
    expect(load).not.toHaveBeenCalled()
    observers[0].cb([{ isIntersecting: true }])
    await flush()
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('keeps loading while still visible after a page, and stops once it scrolls out', async () => {
    let pages = 0
    const load = vi.fn(async () => {
      pages++
      if (pages === 3) observers[0].cb([{ isIntersecting: false }])
      return true
    })
    nearTop(node, { root: null, load })
    observers[0].cb([{ isIntersecting: true }])
    await flush()
    expect(load).toHaveBeenCalledTimes(3)
  })

  it('a load that brings nothing (or fails) does not spin', async () => {
    const load = vi.fn(async () => false)
    nearTop(node, { root: null, load })
    observers[0].cb([{ isIntersecting: true }])
    observers[0].cb([{ isIntersecting: true }])
    await flush()
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('stops observing when destroyed', () => {
    const a = nearTop(node, { root: null, load: async () => true })
    a.destroy()
    expect(observers[0].disconnected).toBe(true)
  })
})
