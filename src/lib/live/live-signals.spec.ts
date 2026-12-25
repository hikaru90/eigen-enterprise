import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LiveSignals } from './live-signals'
import { ALL_TOPICS, LIVE_SILENT_MS } from './wire'

class FakeSocket {
  readonly fns: Record<string, ((e: unknown) => void)[]> = {}
  closed = false
  addEventListener(type: string, fn: (e: never) => void) {
    ;(this.fns[type] ??= []).push(fn as (e: unknown) => void)
  }
  close() {
    this.closed = true
  }
  fire(type: string, e: unknown = {}) {
    for (const fn of this.fns[type] ?? []) fn(e)
  }
  says(topics: string[]) {
    this.fire('message', { data: JSON.stringify({ topics }) })
  }
}

let sockets: FakeSocket[]
let signals: LiveSignals
beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  sockets = []
  signals = new LiveSignals()
  signals.connect({
    open: () => {
      const s = new FakeSocket()
      sockets.push(s)
      return s as never
    },
    now: () => Date.now(),
  })
})
afterEach(() => {
  signals.close()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('LiveSignals', () => {
  it('tells a topic’s listeners once per burst, and nobody else', () => {
    const bell = vi.fn()
    const other = vi.fn()
    signals.on('bell', bell)
    signals.on('module:support', other)
    sockets[0]!.fire('open')
    sockets[0]!.says(['bell'])
    sockets[0]!.says(['bell'])
    sockets[0]!.says([])
    vi.advanceTimersByTime(1_000)
    expect(bell).toHaveBeenCalledTimes(1)
    expect(other).not.toHaveBeenCalled()
  })

  it('connects again after a break and tells every listener once: signals may have been missed', () => {
    const bell = vi.fn()
    signals.on('bell', bell)
    sockets[0]!.fire('open')
    vi.advanceTimersByTime(1_000)
    expect(bell).not.toHaveBeenCalled()
    sockets[0]!.fire('close')
    vi.advanceTimersByTime(1_000)
    expect(sockets).toHaveLength(2)
    sockets[1]!.fire('open')
    vi.advanceTimersByTime(1_000)
    expect(bell).toHaveBeenCalledTimes(1)
  })

  it('replaces a connection that went silent (a laptop that slept)', () => {
    sockets[0]!.fire('open')
    vi.advanceTimersByTime(LIVE_SILENT_MS + 15_000)
    expect(sockets[0]!.closed).toBe(true)
    expect(sockets).toHaveLength(2)
  })

  it('ALL_TOPICS reaches everyone; a stopped listener and a closed channel hear nothing', () => {
    const kept = vi.fn()
    const gone = vi.fn()
    signals.on('bell', kept)
    signals.on('bell', gone)()
    sockets[0]!.fire('open')
    sockets[0]!.says([ALL_TOPICS])
    vi.advanceTimersByTime(1_000)
    expect(kept).toHaveBeenCalledTimes(1)
    expect(gone).not.toHaveBeenCalled()
    signals.close()
    vi.advanceTimersByTime(120_000)
    expect(sockets).toHaveLength(1)
  })
})
