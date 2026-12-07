import type { SlotTarget } from './slots'
import type { AddressInfo } from 'node:net'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LlmNotConfiguredError } from './errors'
import { LINKUP_SEARCH_USD, LINKUP_MODEL, LINKUP_SEARCH_URL, type LinkupLogEntry } from './linkup'
import { readPlatformSearchLinkupKey } from './platform-ai'
import { llmWebSearch, type WebSearchDeps } from './web-search'

const opper: SlotTarget = {
  slot: 'chat',
  source: 'eigeninference',
  config: { provider: 'platform', baseUrl: 'https://api.opper.ai/v3/compat', apiKey: 'sk-OPPER', ruleChat: null, ruleEmbedding: null, modelChat: null, modelEmbedding: null },
  model: '~deepseek/deepseek-flash-latest',
  pool: 'opper',
  route: null,
}

let server: Server | undefined
afterEach(() => new Promise<void>((r) => (server ? server.close(() => r()) : r())))

async function fakeLinkup(status: number, body: string): Promise<{ url: string; seen: Array<{ auth?: string; body: unknown }> }> {
  const seen: Array<{ auth?: string; body: unknown }> = []
  server = createServer(async (req: IncomingMessage, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    seen.push({ auth: req.headers.authorization, body: JSON.parse(raw) })
    res.writeHead(status, { 'content-type': 'application/json' }).end(body)
  })
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r))
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/search`, seen }
}

function deps(url: string, key: string | null, logs: Array<[string, LinkupLogEntry]>, complete = vi.fn()): WebSearchDeps {
  return {
    resolveChat: async () => opper,
    complete,
    linkupKey: () => key,
    capCheck: async () => {},
    linkup: { url, fetch: (...a) => fetch(...a), now: () => 1000, logCall: async (u, e) => void logs.push([u, e]) },
  }
}

describe('web.search on eigenInference (Opper) via Linkup', () => {
  it('goes to the Linkup search endpoint', () => {
    expect(LINKUP_SEARCH_URL).toBe('https://api.linkup.so/v1/search')
  })

  it('searches Linkup with the platform key and returns the answer and sources; one billed eigenInference row', async () => {
    const linkup = await fakeLinkup(
      200,
      JSON.stringify({
        answer: ' Kindred builds websites. ',
        sources: [
          { name: 'Kindred', url: 'https://kindred.example/', snippet: 'We build.', favicon: 'https://favicons.example/k' },
          { name: 'dup', url: 'https://kindred.example/', snippet: 'x' },
          { name: 'Blog', url: 'https://kindred.example/blog', snippet: 'News.' },
        ],
      }),
    )
    const logs: Array<[string, LinkupLogEntry]> = []
    const complete = vi.fn()
    const out = await llmWebSearch({ userId: 'u1', query: ' kindred ', maxResults: 50 }, deps(linkup.url, 'lk-SECRET', logs, complete))
    expect(out).toEqual({
      answer: 'Kindred builds websites.',
      results: [
        { url: 'https://kindred.example/', title: 'Kindred', snippet: 'We build.' },
        { url: 'https://kindred.example/blog', title: 'Blog', snippet: 'News.' },
      ],
    })
    expect(complete).not.toHaveBeenCalled()
    expect(linkup.seen).toEqual([{ auth: 'Bearer lk-SECRET', body: { q: 'kindred', depth: 'standard', outputType: 'sourcedAnswer', maxResults: 10 } }])
    expect(logs).toHaveLength(1)
    const [user, row] = logs[0]!
    expect(user).toBe('u1')
    expect(row).toMatchObject({ provider: 'platform', task: 'assistant.web_search', model: LINKUP_MODEL, gatewayHost: 'api.linkup.so', outcome: 'ok', baseCostUsd: LINKUP_SEARCH_USD })
    expect(JSON.stringify(row)).not.toContain('lk-SECRET')
  })

  it('a Linkup error fails loud and logs an unbilled error row without the key', async () => {
    const linkup = await fakeLinkup(401, JSON.stringify({ statusCode: 401, error: { code: 'UNAUTHORIZED', message: 'Unauthorized action', details: [] } }))
    const logs: Array<[string, LinkupLogEntry]> = []
    await expect(llmWebSearch({ userId: 'u1', query: 'q' }, deps(linkup.url, 'lk-SECRET', logs))).rejects.toThrow(/Linkup search failed/)
    expect(logs).toHaveLength(1)
    expect(logs[0]![1]).toMatchObject({ outcome: 'error', baseCostUsd: 0, task: 'assistant.web_search' })
    expect(JSON.stringify(logs)).not.toContain('lk-SECRET')
  })

  it('a response without an answer or sources fails loud', async () => {
    const linkup = await fakeLinkup(200, JSON.stringify({ answer: 'x' }))
    await expect(llmWebSearch({ userId: 'u1', query: 'q' }, deps(linkup.url, 'k', []))).rejects.toThrow(/missing sources/)
    await new Promise<void>((r) => server!.close(() => r()))
    const noAnswer = await fakeLinkup(200, JSON.stringify({ sources: [] }))
    await expect(llmWebSearch({ userId: 'u1', query: 'q' }, deps(noAnswer.url, 'k', []))).rejects.toThrow(/missing answer/)
  })

  it('without the platform key it fails loud before any call', async () => {
    const linkup = await fakeLinkup(200, '{}')
    const logs: Array<[string, LinkupLogEntry]> = []
    const err = await llmWebSearch({ userId: 'u1', query: 'q' }, deps(linkup.url, null, logs)).catch((e) => e)
    expect(err).toBeInstanceOf(LlmNotConfiguredError)
    expect(String(err.message)).toContain('PLATFORM_SEARCH_LINKUP_API_KEY')
    expect(linkup.seen).toHaveLength(0)
    expect(logs).toHaveLength(0)
  })

  it('checks the member daily cap before searching', async () => {
    const linkup = await fakeLinkup(200, '{"answer":"","sources":[]}')
    const d = deps(linkup.url, 'k', [])
    d.capCheck = async () => {
      throw new Error('cap reached')
    }
    await expect(llmWebSearch({ userId: 'u1', query: 'q' }, d)).rejects.toThrow('cap reached')
    expect(linkup.seen).toHaveLength(0)
  })
})

describe('readPlatformSearchLinkupKey', () => {
  it('present or absent, never a default', () => {
    expect(readPlatformSearchLinkupKey({})).toBeNull()
    expect(readPlatformSearchLinkupKey({ PLATFORM_SEARCH_LINKUP_API_KEY: '  ' })).toBeNull()
    expect(readPlatformSearchLinkupKey({ PLATFORM_SEARCH_LINKUP_API_KEY: ' lk-1 ' })).toBe('lk-1')
  })
})
