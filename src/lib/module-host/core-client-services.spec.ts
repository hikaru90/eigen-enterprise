import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('$app/navigation', () => ({ afterNavigate: vi.fn() }))

import { CallPresence, type PresenceChannel, type PresenceMessage } from '$lib/calls/call-presence.svelte'
import type { CallDto } from '$lib/calls/client'
import { LiveCalls } from '$lib/calls/live-calls.svelte'
import { SelfPresence } from '$lib/messages/self-presence.svelte'
import { CompanyPresence } from '$lib/presence/company-presence.svelte'
import { PresenceFocus } from '$lib/presence/focus.svelte'
import { clientService } from './client-services'
import { keeperService, registerCoreClientServices } from './core-client-services'

/**
 * plan/phase-module-releases.md §13: the nucleus layout's keepers reach islands as client
 * services; every change of what their getters read is announced on their change feed.
 */
let drop: () => void = () => {}
afterEach(() => drop())

const keepers = () => ({
  liveCalls: new LiveCalls(),
  callPresence: new CallPresence(),
  selfPresence: new SelfPresence({ fetch: vi.fn(), hidden: () => false }),
  company: new CompanyPresence({
    me: 'u1',
    open: vi.fn(),
    win: vi.fn(),
    fetch: vi.fn(),
    areaName: () => null,
  }),
  focus: new PresenceFocus(() => {}),
})

describe('core client services', () => {
  it('registers the four keepers under their contract names and removes them again', () => {
    const k = keepers()
    drop = registerCoreClientServices(k)
    expect(clientService('calls.live').get()).toBe(k.liveCalls)
    expect(clientService('calls.presence').get()).toBe(k.callPresence)
    expect(clientService('presence.self').get()).toBe(k.selfPresence)
    expect(clientService('presence.company').get()).toBe(k.company)
    expect(clientService('presence.focus').get()).toBe(k.focus)
    drop()
    drop = () => {}
    expect(() => clientService('calls.live')).toThrow(/service_unavailable/)
  })

  it('serves null for a keeper the layout does not have (presence off), with nothing to hear', () => {
    const k = { ...keepers(), selfPresence: null, company: null }
    drop = registerCoreClientServices(k)
    const self = clientService('presence.self')
    expect(self.get()).toBeNull()
    expect(typeof self.subscribe(() => {})).toBe('function')
  })

  it('announces focus changes (and only real ones)', () => {
    const focus = new PresenceFocus(() => {})
    const fn = vi.fn()
    const off = keeperService(focus).subscribe(fn)
    focus.set({ kind: 'drive_file', id: 'f1' })
    focus.set({ kind: 'drive_file', id: 'f1' })
    expect(fn).toHaveBeenCalledTimes(1)
    off()
    focus.set(null)
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('announces when this browser joins or leaves a call in another tab', () => {
    const presence = new CallPresence()
    let deliver: (m: PresenceMessage) => void = () => {}
    const channel: PresenceChannel = {
      postMessage: () => {},
      addEventListener: (_t, fn) => (deliver = (m) => fn({ data: m } as MessageEvent<PresenceMessage>)),
      close: () => {},
    }
    presence.connect(() => channel)
    const fn = vi.fn()
    keeperService(presence).subscribe(fn)
    deliver({ type: 'here', call: { id: 'c1', title: 'Standup' } })
    expect(fn).toHaveBeenCalledTimes(1)
    expect(presence.current?.id).toBe('c1')
    deliver({ type: 'gone', id: 'c1' })
    expect(fn).toHaveBeenCalledTimes(2)
    expect(presence.current).toBeNull()
  })

  it('announces live call frames', () => {
    const live = new LiveCalls()
    const fn = vi.fn()
    keeperService(live).subscribe(fn)
    live.apply('call.state', {
      id: 'c1',
      state: 'active',
      startedAt: new Date().toISOString(),
      ringUntil: new Date().toISOString(),
      contextKind: 'dm',
      contextId: 'd1',
    } as CallDto)
    expect(fn).toHaveBeenCalled()
    expect(live.calls.map((c) => c.id)).toEqual(['c1'])
  })

  it('announces my status as the server tells it', () => {
    const self = new SelfPresence({ fetch: vi.fn(), hidden: () => false })
    const fn = vi.fn()
    keeperService(self).subscribe(fn)
    self.receive({ status: 'online' } as never)
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it("announces everyone's presence frames", () => {
    const company = keepers().company
    const fn = vi.fn()
    keeperService(company).subscribe(fn)
    company.apply({ people: [], replace: true })
    expect(fn).toHaveBeenCalled()
  })
})
