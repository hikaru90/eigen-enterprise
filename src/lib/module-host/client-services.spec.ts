import { describe, expect, it } from 'vitest'
import { clientService, registerClientService } from './client-services'

describe('client services (plan/phase-module-releases.md §13)', () => {
  it('returns a registered service and throws service_unavailable after its removal', () => {
    const service = { get: () => 'x', subscribe: () => () => {} }
    const off = registerClientService('presence.focus', service)
    expect(clientService('presence.focus')).toBe(service)
    off()
    expect(() => clientService('presence.focus')).toThrow(
      expect.objectContaining({ code: 'service_unavailable' }),
    )
  })

  it('refuses a second registration under one name (fail loud, never shadow)', () => {
    const off = registerClientService('calls.live', { get: () => 1, subscribe: () => () => {} })
    expect(() =>
      registerClientService('calls.live', { get: () => 2, subscribe: () => () => {} }),
    ).toThrow(/already registered/)
    off()
  })

  it('throws service_unavailable for a name the core never registers', () => {
    expect(() => clientService('nope')).toThrow(/service_unavailable/)
  })
})
