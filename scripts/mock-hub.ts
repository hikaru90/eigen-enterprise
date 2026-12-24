/**
 * Mock central Contribute board for e2e (plan/contribute-phone-home.md §6
 * step 5), served as a Playwright webServer next to the mock gateway. The
 * harness app sends to it through CONTRIBUTE_HUB_URL.
 *
 * The hub logic (contract-checked, signature-verified) is mock-hub-core.ts;
 * the module endpoints (/api/hub/modules/*) are the real module-hub service
 * with the TEST-ONLY receipt key.
 *
 * Test-only read endpoint:
 *   GET /__mock-hub/requests → { requests } every request received, oldest
 *                              first: method, path, install id, the raw body,
 *                              whether its signature held, the answer.
 *
 * Test-only review (Cloud's Ops › Modules):
 *   POST /__mock-hub/store/decide {module_id, state: approved | declined, reason?} → { submission }
 *
 * Run: `tsx scripts/mock-hub.ts` (MOCK_HUB_PORT, default 5198).
 */
import http from 'node:http'
import { createMockHub, isModulePath } from './mock-hub-core'

const port = Number(process.env.MOCK_HUB_PORT ?? 5198)
const hub = createMockHub(Date.now, { origin: `http://127.0.0.1:${port}` })

const server = http.createServer((req, res) => {
  const path = (req.url ?? '').split('?')[0]
  const method = req.method ?? 'GET'
  const send = (status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(JSON.stringify(body))
  }
  if (method === 'GET' && path === '/__mock-hub/requests') {
    send(200, { requests: hub.requests })
    return
  }
  let raw = ''
  req.setEncoding('utf8')
  req.on('data', (chunk: string) => (raw += chunk))
  req.on('end', () => {
    if (method === 'POST' && path === '/__mock-hub/store/decide') {
      try {
        const d = JSON.parse(raw) as { module_id: string; state: 'approved' | 'declined'; reason?: string }
        send(200, { submission: hub.decideSubmission(d.module_id, d.state, d.reason ?? null) })
      } catch (err) {
        send(400, { error: err instanceof Error ? err.message : String(err) })
      }
      return
    }
    if (isModulePath(path)) {
      hub
        .receiveModules(method, path, req.headers, raw)
        .then((out) => {
          console.log(`[mock-hub] ${method} ${path} → ${out.status}`)
          if ('bytes' in out) {
            res.writeHead(out.status, { 'content-type': 'application/gzip', 'content-length': String(out.bytes.byteLength) })
            res.end(Buffer.from(out.bytes))
          } else send(out.status, out.answer)
        })
        .catch((err: unknown) => {
          console.error('[mock-hub] module request failed', err)
          send(500, { error: err instanceof Error ? err.message : String(err) })
        })
      return
    }
    const out = hub.receive(method, path, req.headers, raw)
    console.log(`[mock-hub] ${method} ${path} → ${out.status}`)
    send(out.status, out.answer)
  })
})

server.listen(port, '127.0.0.1', () => {
  console.log(`[mock-hub] listening on http://127.0.0.1:${port}`)
})
