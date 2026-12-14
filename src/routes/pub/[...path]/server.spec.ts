import { describe, expect, it } from 'vitest'
import { _clientIp as clientIp } from './+server'

const ev = (socket: string | Error, xff?: string) => ({
  request: new Request('https://os.example/pub/support/chat', { headers: xff ? { 'x-forwarded-for': xff } : {} }),
  getClientAddress: () => {
    if (socket instanceof Error) throw socket
    return socket
  },
})

describe('/pub client address', () => {
  it('behind the local Caddy: the last x-forwarded-for entry, never a client-sent earlier one', () => {
    expect(clientIp(ev('127.0.0.1', 'spoofed.1, 203.0.113.7'))).toBe('203.0.113.7')
    expect(clientIp(ev('::1', '203.0.113.8'))).toBe('203.0.113.8')
    expect(clientIp(ev('::ffff:127.0.0.1', '203.0.113.9'))).toBe('203.0.113.9')
  })
  it('a direct (non-loopback) connection: the socket address, x-forwarded-for ignored', () => {
    expect(clientIp(ev('198.51.100.2', '203.0.113.7'))).toBe('198.51.100.2')
  })
  it('no address at all → null (the host then fails loud)', () => {
    expect(clientIp(ev(new Error('no address')))).toBeNull()
  })
})
