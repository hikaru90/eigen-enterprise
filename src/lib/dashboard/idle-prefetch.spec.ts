import { describe, expect, it, vi } from 'vitest'
import { IdlePrefetch, PREFETCH_EVERY_MS, PREFETCH_FIRST_MS } from './idle-prefetch'

function setup(quiet = true) {
  const timers: Array<{ run: () => void; ms: number; cancelled: boolean }> = []
  const idles: Array<{ run: () => void; cancelled: boolean }> = []
  const state = { quiet }
  const prefetch = vi.fn(async () => {})
  const p = new IdlePrefetch({
    quiet: () => state.quiet,
    prefetch,
    after: (run, ms) => {
      const t = { run, ms, cancelled: false }
      timers.push(t)
      return () => (t.cancelled = true)
    },
    whenIdle: (run) => {
      const t = { run, cancelled: false }
      idles.push(t)
      return () => (t.cancelled = true)
    },
  })
  const fireTimer = () => timers[timers.length - 1].run()
  const fireIdle = async () => {
    idles[idles.length - 1].run()
    await new Promise((r) => setTimeout(r, 0))
  }
  return { p, timers, idles, state, prefetch, fireTimer, fireIdle }
}

describe('idle prefetch of the dashboard', () => {
  it('warms the dashboard soon after start, once the browser is idle, then again every couple of minutes', async () => {
    const { p, timers, prefetch, fireTimer, fireIdle } = setup()
    p.start()
    expect(timers[0].ms).toBe(PREFETCH_FIRST_MS)
    fireTimer()
    expect(prefetch).not.toHaveBeenCalled() // waits for the browser to be idle
    await fireIdle()
    expect(prefetch).toHaveBeenCalledTimes(1)
    expect(timers[1].ms).toBe(PREFETCH_EVERY_MS)
    fireTimer()
    await fireIdle()
    expect(prefetch).toHaveBeenCalledTimes(2)
  })

  it('reads nothing while the tab is busy (assistant replying, page changing, hidden), and tries again later', async () => {
    const { p, timers, idles, state, prefetch, fireTimer, fireIdle } = setup(false)
    p.start()
    fireTimer()
    expect(idles).toHaveLength(0)
    expect(prefetch).not.toHaveBeenCalled()
    expect(timers[1].ms).toBe(PREFETCH_EVERY_MS)
    state.quiet = true
    fireTimer()
    await fireIdle()
    expect(prefetch).toHaveBeenCalledTimes(1)
  })

  it('a failed read does not stop the warming', async () => {
    const { p, timers, prefetch, fireTimer, fireIdle } = setup()
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    prefetch.mockRejectedValueOnce(new Error('offline'))
    p.start()
    fireTimer()
    await fireIdle()
    expect(timers).toHaveLength(2)
    errorSpy.mockRestore()
  })

  it('stop cancels what is waiting', () => {
    const { p, timers, prefetch } = setup()
    p.start()
    p.stop()
    expect(timers[0].cancelled).toBe(true)
    timers[0].run()
    expect(prefetch).not.toHaveBeenCalled()
  })
})
