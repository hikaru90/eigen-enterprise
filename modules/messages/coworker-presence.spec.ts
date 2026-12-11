import { describe, expect, it, vi } from 'vitest'
import { bindTestHost, TestToolError } from 'eigen-sdk/official/test-kernel'
import type { CoworkersPresencePort, PresenceBoard } from 'eigen-sdk/official/published/coworkers/ports'
import { coworkerPresenceVia } from './coworker-presence'

const board: PresenceBoard = { busy: () => false, subscribe: () => () => {} }
bindTestHost()
const unavailable = () => Promise.reject(new TestToolError('port_unavailable', 'Port coworkers.presence is not available.'))

function provider(statuses: Map<string, 'available' | 'busy' | 'capped' | 'paused'>) {
  const listeners = new Set<() => void>()
  const port: CoworkersPresencePort = {
    statuses: async () => statuses,
    subscribe: (_b, fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
  }
  return { port, listeners }
}

describe('the co-workers in Messages, through the port coworkers.presence', () => {
  it('reads each co-worker status from the provider, passing Messages’ typing board', async () => {
    const p = provider(new Map([['c1', 'busy']]))
    const spy = vi.spyOn(p.port, 'statuses')
    const presence = coworkerPresenceVia(board, { lookup: async () => p.port, watch: () => () => {} })
    expect(await presence.statuses()).toEqual(new Map([['c1', 'busy']]))
    expect(spy).toHaveBeenCalledWith(board)
  })

  it('with Co-workers not loaded, no co-worker has a status (they show as paused: none of them works)', async () => {
    const presence = coworkerPresenceVia(board, { lookup: unavailable, watch: () => () => {} })
    expect(await presence.statuses()).toEqual(new Map())
  })

  it('any other failure is a failure', async () => {
    const presence = coworkerPresenceVia(board, { lookup: () => Promise.reject(new Error('boom')), watch: () => () => {} })
    await expect(presence.statuses()).rejects.toThrow('boom')
  })

  it('follows the provider: a load or swap moves the subscription to the current one and tells the listener', async () => {
    const first = provider(new Map())
    const second = provider(new Map())
    let current: CoworkersPresencePort | null = null
    let changed: () => void = () => {}
    const presence = coworkerPresenceVia(board, {
      lookup: async () => current ?? unavailable(),
      watch: (cb) => {
        changed = cb
        return () => {}
      },
    })
    const onChange = vi.fn()
    const off = presence.subscribe(onChange)
    await vi.waitFor(() => expect(onChange).not.toHaveBeenCalled())
    current = first.port
    changed()
    await vi.waitFor(() => expect(first.listeners.size).toBe(1))
    expect(onChange).toHaveBeenCalledTimes(1)
    current = second.port
    changed()
    await vi.waitFor(() => expect(second.listeners.size).toBe(1))
    expect(first.listeners.size).toBe(0)
    ;[...second.listeners][0]!()
    expect(onChange).toHaveBeenCalledTimes(3)
    off()
    expect(second.listeners.size).toBe(0)
  })
})
