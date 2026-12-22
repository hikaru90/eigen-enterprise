import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ENDPOINT_MODELS_TTL_MS, endpointModelIds, resetEndpointModelsCache } from './endpoint-models'
import { LlmNotConfiguredError } from './errors'

const KEY = 'sk-very-secret-key'
const OPPER = { baseUrl: 'https://api.opper.ai/v3/compat', apiKey: KEY }
const GATEWAY = { baseUrl: 'https://gateway.example/v1', apiKey: KEY }

function json(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
}

function listing(ids: unknown[]) {
  return json({ object: 'list', data: ids.map((id) => ({ id, object: 'model' })) })
}

/** Opper's catalogue page (`/v3/models`). */
function catalogue(ids: string[], more: { has_more: boolean; next_offset: number | null } = { has_more: false, next_offset: null }) {
  return json({ models: ids.map((id) => ({ id })), total: ids.length, offset: 0, limit: 1000, ...more })
}

/** Answers per path: the compat/v1 list and (for Opper) its catalogue. */
function provider(list: unknown[], pages: Response[] = []) {
  return vi.fn(async (url: string) => {
    if (url.endsWith('/models') && !url.includes('/v3/models')) return listing(list)
    const page = pages.shift()
    if (!page) throw new Error(`unexpected ${url}`)
    return page
  })
}

beforeEach(() => resetEndpointModelsCache())

describe('endpointModelIds (GET {baseUrl}/models, OpenAI v1)', () => {
  it('lists the ids the endpoint serves, asking with the key as a bearer token', async () => {
    const fetchFn = provider(['qwen/qwen3-embedding-8b', 'qwen/qwen3.8-flash', '', 42])
    const ids = await endpointModelIds(GATEWAY, fetchFn)
    expect([...ids]).toEqual(['qwen/qwen3-embedding-8b', 'qwen/qwen3.8-flash'])
    expect(fetchFn).toHaveBeenCalledTimes(1)
    expect(fetchFn).toHaveBeenCalledWith(
      'https://gateway.example/v1/models',
      expect.objectContaining({ headers: expect.objectContaining({ authorization: `Bearer ${KEY}` }) }),
    )
  })

  it("on Opper's compat base also reads its catalogue, page by page: speech and decision models are only there", async () => {
    const fetchFn = provider(
      ['ovhcloud/Qwen3-Embedding-8B'],
      [catalogue(['mistral/voxtral-mini-transcribe-3-0'], { has_more: true, next_offset: 1000 }), catalogue(['ovhcloud/clef-flash'])],
    )
    const ids = await endpointModelIds(OPPER, fetchFn)
    expect([...ids].sort()).toEqual(['mistral/voxtral-mini-transcribe-3-0', 'ovhcloud/Qwen3-Embedding-8B', 'ovhcloud/clef-flash'])
    expect(fetchFn.mock.calls.map((c) => c[0])).toEqual([
      'https://api.opper.ai/v3/compat/models',
      'https://api.opper.ai/v3/models?offset=0&limit=1000',
      'https://api.opper.ai/v3/models?offset=1000&limit=1000',
    ])
    expect(fetchFn).toHaveBeenLastCalledWith(expect.any(String), expect.objectContaining({ headers: expect.objectContaining({ authorization: `Bearer ${KEY}` }) }))
  })

  it("an Opper catalogue that fails or does not advance fails loud and is not cached", async () => {
    for (const page of [new Response('nope', { status: 503 }), json({ data: [] }), catalogue(['a/b'], { has_more: true, next_offset: 0 })]) {
      resetEndpointModelsCache()
      const err = await endpointModelIds(OPPER, provider(['x/y'], [page])).catch((e: unknown) => e)
      expect(err).toBeInstanceOf(LlmNotConfiguredError)
      expect((err as Error).message).not.toContain(KEY)
    }
  })

  it('normalizes a trailing slash and caches per base URL and key within the TTL, then asks again', async () => {
    let t = 1_000
    const now = () => t
    const fetchFn = provider(['a/b'])
    await endpointModelIds({ ...GATEWAY, baseUrl: 'https://gateway.example/v1/' }, fetchFn, now)
    expect(fetchFn).toHaveBeenLastCalledWith('https://gateway.example/v1/models', expect.anything())
    await endpointModelIds(GATEWAY, fetchFn, now)
    expect(fetchFn).toHaveBeenCalledTimes(1)
    // another base URL is its own entry, and so is another key (it may see other models)
    await endpointModelIds({ baseUrl: 'https://other.example/v1', apiKey: KEY }, fetchFn, now)
    expect(fetchFn).toHaveBeenCalledTimes(2)
    await endpointModelIds({ ...GATEWAY, apiKey: 'sk-other-key' }, fetchFn, now)
    expect(fetchFn).toHaveBeenCalledTimes(3)
    t += ENDPOINT_MODELS_TTL_MS
    await endpointModelIds(GATEWAY, fetchFn, now)
    expect(fetchFn).toHaveBeenCalledTimes(4)
  })

  it('a non-OK answer, a body without a data list, or a network error fails loud and is not cached; the key is never in the message', async () => {
    const failures: Array<[() => Promise<Response>, RegExp]> = [
      [async () => new Response('nope', { status: 401 }), /answered 401 to https:\/\/gateway\.example\/v1\/models/],
      [async () => new Response(JSON.stringify({ models: [] }), { status: 200 }), /no "data" list/],
      [async () => new Response('not json', { status: 200 }), /no "data" list/],
      [
        async () => {
          throw new Error('connect ECONNREFUSED')
        },
        /Could not list the models of the company endpoint.*ECONNREFUSED/,
      ],
    ]
    for (const [answer, message] of failures) {
      const fetchFn = vi.fn(answer)
      const err = await endpointModelIds(GATEWAY, fetchFn).catch((e: unknown) => e)
      expect(err).toBeInstanceOf(LlmNotConfiguredError)
      expect((err as Error).message).toMatch(message)
      expect((err as Error).message).not.toContain(KEY)
      // not cached: the next call asks again
      await endpointModelIds(GATEWAY, fetchFn).catch(() => undefined)
      expect(fetchFn).toHaveBeenCalledTimes(2)
    }
  })

  it('an endpoint without a URL fails loud without asking anything', async () => {
    const fetchFn = vi.fn()
    await expect(endpointModelIds({ baseUrl: '  ', apiKey: KEY }, fetchFn)).rejects.toBeInstanceOf(LlmNotConfiguredError)
    expect(fetchFn).not.toHaveBeenCalled()
  })
})
