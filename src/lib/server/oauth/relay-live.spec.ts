import { generateKeyPairSync } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import type { ContributeInstallKey } from '$lib/ports/contribute'
import { liveRelayIdentity, relayOrigin } from './relay-live'

function makeKey(): ContributeInstallKey {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  return {
    installId: '11111111-2222-4333-8444-555555555555',
    publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    privateKey: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
  }
}

describe('relay-live (CONNECT_RELAY_URL)', () => {
  it('validates CONNECT_RELAY_URL origin strictly', () => {
    expect(relayOrigin('https://connect.eigenenterprise.app')).toBe('https://connect.eigenenterprise.app')
    expect(relayOrigin('https://connect.eigenenterprise.app/ignored')).toBe('https://connect.eigenenterprise.app')
    expect(() => relayOrigin('not-a-url')).toThrow(/CONNECT_RELAY_URL is not a URL/)
    expect(() => relayOrigin('ftp://connect.eigenenterprise.app')).toThrow(/CONNECT_RELAY_URL must be http\(s\)/)
  })

  it('registers directly at the relay origin once and re-registers after unauthorized()', async () => {
    const key = makeKey()
    const calls: { url: string; method?: string; body?: string }[] = []
    const fetchFn: typeof fetch = vi.fn(async (input, init) => {
      calls.push({ url: String(input), method: init?.method, body: typeof init?.body === 'string' ? init.body : undefined })
      return new Response(JSON.stringify({ ok: true }), { status: 201, headers: { 'content-type': 'application/json' } })
    })

    const id = liveRelayIdentity('https://connect.eigenenterprise.app', fetchFn, async () => key)

    expect(await id.ready()).toBeNull()
    expect(await id.ready()).toBeNull()
    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toBe('https://connect.eigenenterprise.app/api/hub/register')
    expect(calls[0]?.method).toBe('POST')
    expect(JSON.parse(calls[0]?.body ?? '{}')).toMatchObject({
      v: 1,
      install_id: key.installId,
      public_key: key.publicKey,
    })

    await id.unauthorized()
    expect(await id.ready()).toBeNull()
    expect(calls).toHaveLength(2)
  })

  it('signs requests to the relay origin', async () => {
    const key = makeKey()
    let seenHeaders: Record<string, string> = {}
    let seenUrl = ''
    const fetchFn: typeof fetch = vi.fn(async (input, init) => {
      seenUrl = String(input)
      seenHeaders = (init?.headers ?? {}) as Record<string, string>
      return new Response(JSON.stringify({ providers: [] }), { status: 200 })
    })

    const id = liveRelayIdentity('https://connect.eigenenterprise.app', fetchFn, async () => key)
    const out = await id.send({ method: 'GET', path: '/api/hub/connect/offer', body: '' })

    expect(out.status).toBe(200)
    expect(seenUrl).toBe('https://connect.eigenenterprise.app/api/hub/connect/offer')
    expect(seenHeaders['x-ee-install']).toBe(key.installId)
    expect(seenHeaders['x-ee-signature']).toBeTruthy()
  })

  it('surfaces registration errors (403, 5xx, network) without caching success', async () => {
    const key = makeKey()
    const responses = [
      () => Promise.reject(new Error('ECONNREFUSED')),
      () => Promise.resolve(new Response(JSON.stringify({ error: 'revoked' }), { status: 403 })),
      () => Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 })),
    ]
    const fetchFn: typeof fetch = vi.fn(() => responses.shift()!())

    const id = liveRelayIdentity('https://connect.eigenenterprise.app', fetchFn, async () => key)

    expect(await id.ready()).toMatch(/Could not reach eigenEnterprise’s sign-in relay.*ECONNREFUSED/)
    expect(await id.ready()).toMatch(/not allowed to use eigenEnterprise’s sign-in relay.*revoked/)
    expect(await id.ready()).toBeNull()
  })
})
