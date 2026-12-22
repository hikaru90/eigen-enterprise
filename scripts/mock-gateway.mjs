/**
 * Mock fixtures for e2e, served as a second playwright webServer.
 *
 * 1. OpenAI-compatible LLM gateway (/v1) — the onboarding wizard verifies
 *    credentials with a REAL server-side gateway call, so e2e needs a gateway that
 *    actually answers. Chat completions answer with NATIVE tool_calls then a
 *    plain answer; prompt markers [mock-tool:<name>] / [mock-delay:<ms>] and env
 *    MOCK_GATEWAY_DELAY_MS are documented in scripts/mock-gateway-chat.mjs.
 * 2. models.dev catalog fixture (/models.dev.json) — MODELS_DEV_CATALOG_URL override.
 * 3. Embeddings (/v1/embeddings): deterministic vectors — see scripts/mock-gateway-embeddings.mjs.
 * 4. eigenInference on Opper (base `/v3/compat`): chat + embeddings under it, decisions at
 *    `/v3/compat/v1/systemone`, speech at `/v3/audio/transcriptions` + `/v3/audio/speech`,
 *    cost in `usage.cost` or `x-opper-cost` — see scripts/mock-gateway-opper.mjs. e2e saves
 *    the company's own endpoint (BYOK) on this base, so every slot runs there.
 * 5. The endpoint's model list (`/v3/compat/models`, `/v1/models`) — see scripts/mock-gateway-models.mjs.
 */
import http from 'node:http'
import { mockChatCompletion } from './mock-gateway-chat.mjs'
import { mockEmbeddings } from './mock-gateway-embeddings.mjs'
import { mockModelList } from './mock-gateway-models.mjs'
import {
  OPPER_COMPAT_PREFIX,
  OPPER_DECISIONS_PATH,
  OPPER_SPEECH_PATH,
  OPPER_TRANSCRIPTIONS_PATH,
  mockOpperDecision,
  mockOpperSpeech,
  mockOpperTranscription,
  opperEmbeddingHeaders,
} from './mock-gateway-opper.mjs'

const port = Number(process.env.MOCK_GATEWAY_PORT ?? 5199)

const CATALOG_FIXTURE = {
  mockgroq: {
    id: 'mockgroq',
    name: 'MockGroq',
    env: ['MOCKGROQ_API_KEY'],
    npm: '@ai-sdk/openai-compatible',
    api: `http://127.0.0.1:${port}/v1`,
    doc: 'https://mock.test/docs',
    models: {
      'mock-chat-model': {
        id: 'mock-chat-model',
        name: 'Mock Chat Model',
        modalities: { input: ['text'], output: ['text'] },
      },
      'mock-embed-model': {
        id: 'mock-embed-model',
        name: 'Mock Embed Model',
        modalities: { input: ['text'], output: ['embedding'] },
      },
    },
  },
}

const server = http.createServer((req, res) => {
  const url = req.url ?? ''
  const auth = req.headers.authorization ?? ''

  const send = (status, body, headers = {}) => {
    res.writeHead(status, { 'content-type': 'application/json', ...headers })
    res.end(JSON.stringify(body))
  }
  /** Reads a JSON body, then answers with `handle(body)` ({ status, headers?, body }). */
  const jsonRoute = (handle) => {
    let raw = ''
    req.on('data', (chunk) => (raw += chunk))
    req.on('end', () => {
      let body
      try {
        body = JSON.parse(raw)
      } catch {
        send(400, { error: { message: 'mock gateway: request body is not JSON' } })
        return
      }
      const out = handle(body)
      send(out.status, out.body, out.headers ?? {})
    })
  }

  // --- models.dev catalog fixture --------------------------------------------
  if (req.method === 'GET' && url === '/models.dev.json') {
    send(200, CATALOG_FIXTURE)
    return
  }

  // --- OpenAI-compatible gateway (/v1) -----------------------------------------
  if (!auth.startsWith('Bearer ') || auth.length <= 'Bearer '.length) {
    send(401, { error: { message: 'Missing or malformed Authorization header' } })
    return
  }
  // --- the endpoint's model list (scripts/mock-gateway-models.mjs) --------------
  const modelList = req.method === 'GET' ? mockModelList(url) : null
  if (modelList) {
    send(200, modelList)
    return
  }
  // --- eigenInference on Opper (scripts/mock-gateway-opper.mjs) ---------------
  if (req.method === 'POST' && url === OPPER_DECISIONS_PATH) {
    jsonRoute(mockOpperDecision)
    return
  }
  if (req.method === 'POST' && url === OPPER_TRANSCRIPTIONS_PATH) {
    jsonRoute(mockOpperTranscription)
    return
  }
  if (req.method === 'POST' && url === OPPER_SPEECH_PATH) {
    jsonRoute(mockOpperSpeech)
    return
  }
  if (req.method === 'POST' && url === `${OPPER_COMPAT_PREFIX}/embeddings`) {
    jsonRoute((body) => {
      const out = mockEmbeddings(body)
      return out.status === 200 ? { ...out, headers: opperEmbeddingHeaders() } : out
    })
    return
  }

  if (req.method === 'POST' && url.endsWith('/chat/completions')) {
    let raw = ''
    req.on('data', (chunk) => (raw += chunk))
    req.on('end', () => {
      let body
      try {
        body = JSON.parse(raw)
      } catch {
        send(400, { error: { message: 'mock gateway: request body is not JSON' } })
        return
      }
      // Native tool_calls + optional delay: see scripts/mock-gateway-chat.mjs.
      const { delayMs, response } = mockChatCompletion(body, process.env)
      if (delayMs > 0) {
        console.log(`[mock-gateway] delaying completion ${delayMs} ms`)
        setTimeout(() => send(200, response), delayMs)
      } else {
        send(200, response)
      }
    })
    return
  }
  if (req.method === 'POST' && url.endsWith('/embeddings')) {
    let raw = ''
    req.on('data', (chunk) => (raw += chunk))
    req.on('end', () => {
      let body
      try {
        body = JSON.parse(raw)
      } catch {
        send(400, { error: { message: 'mock gateway: request body is not JSON' } })
        return
      }
      const { status, body: answer } = mockEmbeddings(body)
      send(status, answer)
    })
    return
  }
  const ruleMatch = req.method === 'GET' ? url.match(/\/routing-rules\/([^/]+)$/) : null
  if (ruleMatch) {
    send(200, { data: { model: 'mock-rule-model', provider: { data_residency: 'EU' } } })
    return
  }

  send(404, { error: { message: `mock gateway has no route for ${req.method} ${url}` } })
})

server.listen(port, '127.0.0.1', () => {
  console.log(`[mock-gateway] listening on http://127.0.0.1:${port}`)
})
