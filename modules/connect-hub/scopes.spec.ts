import { describe, expect, it } from 'vitest'
import { checkReturnTo, RELAY_SCOPES, relayCallbackPath, scopesNotOffered } from './scopes'

describe('the relay scope allowlist (plan/phase-connect-relay.md §2)', () => {
  it('offers exactly the verified scopes per provider', () => {
    expect(RELAY_SCOPES.google).toEqual([
      'openid',
      'email',
      'https://www.googleapis.com/auth/calendar.events',
      'https://www.googleapis.com/auth/webmasters.readonly',
    ])
    expect(RELAY_SCOPES.microsoft).toEqual(['offline_access', 'User.Read', 'Calendars.ReadWrite'])
  })

  it('names every requested scope it does not offer, by exact match', () => {
    expect(scopesNotOffered('google', ['openid', 'https://www.googleapis.com/auth/calendar.events'])).toEqual([])
    expect(scopesNotOffered('google', ['https://www.googleapis.com/auth/gmail.readonly', 'email'])).toEqual(['https://www.googleapis.com/auth/gmail.readonly'])
    expect(scopesNotOffered('google', ['https://www.googleapis.com/auth/calendar'])).toEqual(['https://www.googleapis.com/auth/calendar'])
    expect(scopesNotOffered('microsoft', ['Mail.Read', 'calendars.readwrite'])).toEqual(['Mail.Read', 'calendars.readwrite'])
    // A Google scope is not offered for Microsoft.
    expect(scopesNotOffered('microsoft', ['openid'])).toEqual(['openid'])
  })

  it('names the relay callback path per provider', () => {
    expect(relayCallbackPath('google')).toBe('/api/hub/connect/google/callback')
    expect(relayCallbackPath('microsoft')).toBe('/api/hub/connect/microsoft/callback')
  })
})

describe('returnTo', () => {
  it('accepts https ending in the provider relay path, query kept', () => {
    const r = checkReturnTo('google', 'https://os.acme.example/api/oauth/google/relay?s=abc')
    expect(r.ok && r.url.searchParams.get('s')).toBe('abc')
  })

  it.each([
    ['http://os.acme.example/api/oauth/google/relay', 'https'],
    ['https://os.acme.example/api/oauth/microsoft/relay', '/api/oauth/google/relay'],
    ['https://os.acme.example/api/oauth/google/callback', '/api/oauth/google/relay'],
    ['https://u:p@os.acme.example/api/oauth/google/relay', 'credentials'],
    ['https://os.acme.example/api/oauth/google/relay#x', 'fragment'],
    ['https://os.acme.example/api/oauth/google/relay?handoff=x', 'handoff'],
    ['/api/oauth/google/relay', 'absolute'],
  ])('refuses %s', (raw, reason) => {
    const r = checkReturnTo('google', raw)
    expect(r.ok).toBe(false)
    expect(!r.ok && r.reason).toContain(reason)
  })
})
