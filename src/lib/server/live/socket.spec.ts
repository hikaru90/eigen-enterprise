import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LiveHub } from './hub'
import { createLiveUpgrade, sameOrigin } from './socket'
import { serveLiveUpgrades } from '../../../../scripts/live-upgrade.mjs'

const HANDLER = Symbol.for('eigenenterprise.live.upgrade')
const slot = globalThis as unknown as Record<symbol, unknown>

let http: Server
let hub: LiveHub
let port: number
let before: unknown
beforeEach(async () => {
  hub = new LiveHub()
  before = slot[HANDLER]
  slot[HANDLER] = createLiveUpgrade({ hub: async () => hub, signedInAs: async (h) => h.get('cookie')?.replace('user=', '') ?? null })
  http = createServer()
  serveLiveUpgrades(http)
  await new Promise<void>((done) => http.listen(0, '127.0.0.1', done))
  port = (http.address() as AddressInfo).port
})
afterEach(async () => {
  slot[HANDLER] = before
  http.closeAllConnections()
  await new Promise((done) => http.close(done))
})

async function open(headers: Record<string, string>, path = '/api/live') {
  const { default: WS } = (await import('ws')) as unknown as {
    default: new (url: string, o: { headers: Record<string, string> }) => { on(e: string, fn: (...a: never[]) => void): void; terminate(): void }
  }
  const got: string[][] = []
  const ws = new WS(`ws://127.0.0.1:${port}${path}`, { headers })
  const result = await new Promise<number | 'open'>((done) => {
    ws.on('open', () => done('open'))
    ws.on('unexpected-response', (_req: never, res: { statusCode: number }) => done(res.statusCode))
    ws.on('error', () => {})
    ws.on('message', (data: Buffer) => got.push((JSON.parse(data.toString()) as { topics: string[] }).topics))
  })
  return { result, got, end: () => ws.terminate() }
}
const own = () => `http://127.0.0.1:${port}`

describe('the live socket', () => {
  it('tells a person’s tabs what changed for them, and everyone what changed for all', async () => {
    const anna = await open({ origin: own(), cookie: 'user=anna' })
    const ben = await open({ origin: own(), cookie: 'user=ben' })
    expect([anna.result, ben.result]).toEqual(['open', 'open'])
    await vi.waitFor(() => expect(hub.size).toBe(2))
    hub.heard(JSON.stringify({ to: 'anna', topic: 'bell' }))
    hub.heard(JSON.stringify({ to: null, topic: 'module:support' }))
    await vi.waitFor(() => expect(anna.got).toEqual([['bell'], ['module:support']]))
    await vi.waitFor(() => expect(ben.got).toEqual([['module:support']]))
    anna.end()
    await vi.waitFor(() => expect(hub.size).toBe(1))
    ben.end()
  })

  it('refuses another site’s page, someone not signed in, and any other path', async () => {
    expect((await open({ origin: 'https://evil.example', cookie: 'user=anna' })).result).toBe(403)
    expect((await open({ cookie: 'user=anna' })).result).toBe(403)
    expect((await open({ origin: own() })).result).toBe(401)
    expect((await open({ origin: own(), cookie: 'user=anna' }, '/api/other')).result).toBe(404)
    expect(hub.size).toBe(0)
  })

  it('says 503 while the app is still starting', async () => {
    slot[HANDLER] = undefined
    expect((await open({ origin: own(), cookie: 'user=anna' })).result).toBe(503)
  })

  it('compares the Origin with the host asked for', () => {
    expect(sameOrigin({ headers: { origin: 'https://os.k.de', host: 'os.k.de' } })).toBe(true)
    expect(sameOrigin({ headers: { origin: 'https://os.k.de.evil.example', host: 'os.k.de' } })).toBe(false)
    expect(sameOrigin({ headers: { origin: 'null', host: 'os.k.de' } })).toBe(false)
  })

  it('a malformed signal is said loudly and told to nobody', () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    const send = vi.fn()
    hub.add('anna', send)
    hub.heard('nope')
    hub.heard('{"to":"anna"}')
    expect(send).not.toHaveBeenCalled()
    expect(said).toHaveBeenCalledTimes(2)
    said.mockRestore()
  })
})
