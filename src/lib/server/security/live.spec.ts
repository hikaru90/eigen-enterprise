import type { AddressInfo } from 'node:net'
import { createServer, type RequestListener, type Server } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('$app/environment', () => ({ building: false, dev: false, browser: false }))
vi.mock('$lib/server/db', () => ({ companyDb: () => ({}) }))
vi.mock('$lib/server/db/auth-db', () => ({ authDb: {} }))

import { endpointOnThisServer, httpAnswer } from './live'

let server: Server | null = null
afterEach(() => server?.close())
async function answering(listener: RequestListener): Promise<number> {
  server = createServer(listener)
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r))
  return (server.address() as AddressInfo).port
}

describe('httpAnswer', () => {
  it('a redirect to https is fine; a page, or a redirect that stays on http, is not', async () => {
    expect(await httpAnswer('127.0.0.1', await answering((_, res) => res.writeHead(308, { location: 'https://os.test/' }).end()))).toBe('redirects')
    server!.close()
    expect(await httpAnswer('127.0.0.1', await answering((_, res) => res.end('hello')))).toBe('plain')
    server!.close()
    expect(await httpAnswer('127.0.0.1', await answering((_, res) => res.writeHead(302, { location: '/login' }).end()))).toBe('plain')
  })
  it('any other answer, or none, is not an answer', async () => {
    const port = await answering((_, res) => res.writeHead(502).end())
    await expect(httpAnswer('127.0.0.1', port)).rejects.toThrow('502')
    await new Promise((r) => server!.close(r))
    await expect(httpAnswer('127.0.0.1', port)).rejects.toThrow()
  })
})

describe('endpointOnThisServer', () => {
  const console = async () => '203.0.113.7'
  it('loopback and the console’s own address are this server, another address is not', async () => {
    expect(await endpointOnThisServer('http://127.0.0.1:9000', console)).toBe(true)
    expect(await endpointOnThisServer('http://[::1]:9000', console)).toBe(true)
    expect(await endpointOnThisServer('https://203.0.113.7', console)).toBe(true)
    expect(await endpointOnThisServer('https://198.51.100.1', console)).toBe(false)
  })
})
