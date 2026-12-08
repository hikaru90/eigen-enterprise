import { describe, expect, it } from 'vitest'
import { renderCaddyConfig, type CaddyInput } from './caddy.ts'

type Server = { listen: string[]; routes: unknown[]; listener_wrappers?: unknown[] }
const servers = (over: Partial<CaddyInput> = {}) =>
  (
    renderCaddyConfig({
      routes: [{ host: 'os.example.com', workload: 'os' }],
      upstreams: { os: { kind: 'proxy', port: 4100 } },
      acmeEmail: null,
      trustedProxy: null,
      ...over,
    }) as { apps: { http: { servers: Record<string, Server> } } }
  ).apps.http.servers

/** The only thing port 80 ever answers (ACME HTTP challenges come before routes in Caddy). */
const REDIRECT = [
  {
    handle: [
      { handler: 'static_response', status_code: 308, headers: { Location: ['https://{http.request.host}{http.request.uri}'], Connection: ['close'] } },
    ],
  },
]

describe('caddy: plain HTTP redirects to HTTPS unless the company allows it for a host', () => {
  it('the server with the app routes does not listen on :80', () => {
    expect(servers().ee!.listen).toEqual([':443'])
  })

  it('port 80 redirects everything, also while suspended and with previews', () => {
    const preview = { host: 'pv1.preview.os.example.com', upstream: { dial: '127.0.0.1:5000', port: 5173 } }
    for (const over of [{}, { suspended: true }, { previews: [preview] }]) {
      const s = servers(over)
      expect(s['ee-http']).toEqual({ listen: [':80'], routes: REDIRECT })
    }
  })

  it('behind a router, port 80 takes the PROXY header from it too', () => {
    const s = servers({ trustedProxy: '10.0.0.1/32' })
    expect(s['ee-http']).toEqual({
      listen: [':80'],
      routes: REDIRECT,
      listener_wrappers: [{ wrapper: 'proxy_protocol', allow: ['10.0.0.1/32'], timeout: '5s' }],
    })
  })

  it('a host with allowHttp answers on :80 with the same route; every other host still redirects', () => {
    const s = servers({
      routes: [
        { host: 'os.example.com', workload: 'os' },
        { host: 'shop.example.com', workload: 'os', allowPaths: ['/s/*'], allowHttp: true },
      ],
    })
    const shop = s.ee!.routes[1]
    expect(shop).toMatchObject({ match: [{ host: ['shop.example.com'] }] })
    expect(s['ee-http']!.routes).toEqual([shop, ...REDIRECT])
  })
})
