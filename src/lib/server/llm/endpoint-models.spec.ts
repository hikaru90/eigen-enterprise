import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ENDPOINT_MODELS_TTL_MS, endpointModelIds, resetEndpointModelsCache } from './endpoint-models'
import { LlmNotConfiguredError } from './errors'

const KEY = 'sk-very-secret-key'
const OPPER = { baseUrl: 'https://api.opper.ai/v3/compat', apiKey: KEY }

function listing(ids: unknown[]) {
  return new Response(JSON.stringify({ object: 'list', data: ids.map((id) => ({ id, object: 'model' })) }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

beforeEach(() => resetEndpointModelsCache())

describe('endpointModelIds (GET {baseUrl}/models, OpenAI v1)', () => {
  it('lists the ids the endpoint serves, asking with the key as a bearer token', async () => {
    const fetchFn = vi.fn(async () => listing(['ovhcloud/clef-flash', 'mistral/voxtral-mini-tts-3-0', '', 42]))
    const ids = await endpointModelIds(OPPER, fetchFn)
    expect([...ids]).toEqual(['ovhcloud/clef-flash', 'mistral/voxtral-mini-tts-3-0'])
    expect(fetchFn).toHaveBeenCalledWith(
      'https://api.opper.ai/v3/compat/models',
      expect.objectContaining({ headers: expect.objectContaining({ authorization: `Bearer ${KEY}` }) }),
    )
  })

  it('normalizes a trailing slash and caches per base URL within the TTL, then asks again', async () => {
    let t = 1_000
    const now = () => t
    const fetchFn = vi.fn(async () => listing(['a/b']))
    await endpointModelIds({ ...OPPER, baseUrl: 'https://api.opper.ai/v3/compat/' }, fetchFn, now)
    expect(fetchFn).toHaveBeenLastCalledWith('https://api.opper.ai/v3/compat/models', expect.anything())
    await endpointModelIds(OPPER, fetchFn, now)
    expect(fetchFn).toHaveBeenCalledTimes(1)
    // another base URL is its own entry
    await endpointModelIds({ baseUrl: 'https://openrouter.ai/api/v1', apiKey: KEY }, fetchFn, now)
    expect(fetchFn).toHaveBeenCalledTimes(2)
    t += ENDPOINT_MODELS_TTL_MS
    await endpointModelIds(OPPER, fetchFn, now)
    expect(fetchFn).toHaveBeenCalledTimes(3)
  })

  it('a non-OK answer, a body without a data list, or a network error fails loud and is not cached; the key is never in the message', async () => {
    const failures: Array<[() => Promise<Response>, RegExp]> = [
      [async () => new Response('nope', { status: 401 }), /answered 401 to https:\/\/api\.opper\.ai\/v3\/compat\/models/],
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
      const err = await endpointModelIds(OPPER, fetchFn).catch((e: unknown) => e)
      expect(err).toBeInstanceOf(LlmNotConfiguredError)
      expect((err as Error).message).toMatch(message)
      expect((err as Error).message).not.toContain(KEY)
      // not cached: the next call asks again
      await endpointModelIds(OPPER, fetchFn).catch(() => undefined)
      expect(fetchFn).toHaveBeenCalledTimes(2)
    }
  })

  it('an endpoint without a URL fails loud without asking anything', async () => {
    const fetchFn = vi.fn()
    await expect(endpointModelIds({ baseUrl: '  ', apiKey: KEY }, fetchFn)).rejects.toBeInstanceOf(LlmNotConfiguredError)
    expect(fetchFn).not.toHaveBeenCalled()
  })
})
