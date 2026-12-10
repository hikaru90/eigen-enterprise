import { describe, expect, it } from 'vitest'
import { settingsSchema } from './company-repo.ts'
import { connectRelayEnv, OFFICIAL_CONNECT_RELAY, parseConnectRelayFlag, resolveConnectRelay } from './connect-relay.ts'

describe('connect-relay', () => {
  it('defaults to the dedicated neutral relay URL on eigenenterprise.app', () => {
    expect(OFFICIAL_CONNECT_RELAY).toBe('https://connect.eigenenterprise.app')
    expect(settingsSchema.parse({ consoleHost: 'os.example.com' }).connectRelay).toBe(OFFICIAL_CONNECT_RELAY)
  })

  it('keeps the stored choice on upgrade unless explicitly overridden', () => {
    expect(resolveConnectRelay(undefined, 'off')).toBe('off')
    expect(resolveConnectRelay(undefined, 'https://relay.example.com')).toBe('https://relay.example.com')
    expect(resolveConnectRelay('off', OFFICIAL_CONNECT_RELAY)).toBe('off')
    expect(resolveConnectRelay('https://relay.example.com', 'off')).toBe('https://relay.example.com')
  })

  it('parses --connect-relay strictly (https origin only, or off)', () => {
    expect(parseConnectRelayFlag('off')).toBe('off')
    expect(parseConnectRelayFlag('https://connect.eigenenterprise.app')).toBe('https://connect.eigenenterprise.app')
    expect(() => parseConnectRelayFlag('connect.eigenenterprise.app')).toThrow(/--connect-relay/)
    expect(() => parseConnectRelayFlag('http://connect.eigenenterprise.app')).toThrow(/must use https/)
    expect(() => parseConnectRelayFlag('https://connect.eigenenterprise.app/api')).toThrow(/origin only/)
  })

  it('renders CONNECT_RELAY_URL into the os env and removes it when off', () => {
    expect(connectRelayEnv({ ORIGIN: 'https://os.example.com' }, OFFICIAL_CONNECT_RELAY)).toEqual({
      ORIGIN: 'https://os.example.com',
      CONNECT_RELAY_URL: OFFICIAL_CONNECT_RELAY,
    })
    expect(connectRelayEnv({ ORIGIN: 'https://os.example.com', CONNECT_RELAY_URL: OFFICIAL_CONNECT_RELAY }, 'off')).toEqual({
      ORIGIN: 'https://os.example.com',
    })
  })
})
