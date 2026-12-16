import { LlmNotConfiguredError } from './errors'

/**
 * The model ids the company's own endpoint serves (bring your own key, Settings → AI provider →
 * Advanced). Keys are interchangeable: every endpoint speaks OpenAI v1, so its model names come
 * from the endpoint itself — `GET {baseUrl}/models` (Opper's compat base
 * https://api.opper.ai/v3/compat, OpenRouter's https://openrouter.ai/api/v1, any gateway of your
 * own). A pool model runs there under whichever of its route ids the list names (exact ids,
 * model-pool.ts {@link endpointRouteFor}); nothing is guessed from the URL.
 *
 * Cached per base URL for {@link ENDPOINT_MODELS_TTL_MS}; a failed lookup is never cached and
 * fails loud (LlmNotConfiguredError). The key goes only in the Authorization header, never in a
 * message or log.
 */

export const ENDPOINT_MODELS_TTL_MS = 10 * 60 * 1000
const TIMEOUT_MS = 10_000

type FetchFn = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<Response>

const cache = new Map<string, { at: number; ids: ReadonlySet<string> }>()

export function resetEndpointModelsCache(): void {
  cache.clear()
}

function normalizedBase(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '')
}

export async function endpointModelIds(
  endpoint: { baseUrl: string; apiKey: string },
  fetchFn: FetchFn = (url, init) => fetch(url, init),
  now: () => number = Date.now,
): Promise<ReadonlySet<string>> {
  const base = normalizedBase(endpoint.baseUrl)
  if (!base) throw new LlmNotConfiguredError('The company endpoint has no URL. Save one under Settings → AI provider → Advanced.')
  const hit = cache.get(base)
  if (hit && now() - hit.at < ENDPOINT_MODELS_TTL_MS) return hit.ids

  let res: Response
  try {
    res = await fetchFn(`${base}/models`, {
      headers: { authorization: `Bearer ${endpoint.apiKey}`, accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch (err) {
    throw new LlmNotConfiguredError(
      `Could not list the models of the company endpoint (${base}/models): ${err instanceof Error ? err.message : String(err)}.`,
    )
  }
  if (!res.ok) {
    throw new LlmNotConfiguredError(`The company endpoint answered ${res.status} to ${base}/models, so its models are unknown.`)
  }
  const body = (await res.json().catch(() => null)) as { data?: unknown } | null
  if (!body || !Array.isArray(body.data)) {
    throw new LlmNotConfiguredError(`The company endpoint's ${base}/models answer has no "data" list (OpenAI v1 models format).`)
  }
  const ids = new Set<string>()
  for (const entry of body.data) {
    const id = (entry as { id?: unknown } | null)?.id
    if (typeof id === 'string' && id.length > 0) ids.add(id)
  }
  cache.set(base, { at: now(), ids })
  return ids
}
