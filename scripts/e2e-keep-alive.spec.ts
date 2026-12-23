import { createServer } from 'vite'
import { expect, it } from 'vitest'
import { E2E_KEEP_ALIVE_MS, e2eKeepAlive } from './e2e-keep-alive.mjs'

it('a Vite server with the plugin keeps idle connections open past any pause in a journey', async () => {
  const server = await createServer({ configFile: false, logLevel: 'silent', plugins: [e2eKeepAlive()], server: { ws: false } })
  try {
    expect(server.httpServer).toHaveProperty('keepAliveTimeout', E2E_KEEP_ALIVE_MS)
  } finally {
    await server.close()
  }
})
