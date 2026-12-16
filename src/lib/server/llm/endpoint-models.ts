import { LlmNotConfiguredError } from './errors'

/**
 * The model ids the company's own endpoint serves (bring your own key, Settings → AI provider →
 * Advanced). Keys are interchangeable: every endpoint speaks OpenAI v1, so its model names come
 * from the endpoint itself — `GET {baseUrl}/models` (Opper's compat base
 * https://api.opper.ai/v3/compat, OpenRouter's https://openrouter.ai/api/v1, any gateway of your
 * own). A pool model runs there under whichever of its route ids the list names (exact ids,
 * model-pool.ts {@link endpointRouteFor}). One exception, Opper: its v1 list omits speech and
 * decision models, so an Opper compat base also reads its catalogue ({@link opperCatalogueIds}).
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
  if (base.endsWith(OPPER_COMPAT_SUFFIX)) {
    for (const id of await opperCatalogueIds(base.slice(0, -'/compat'.length), endpoint.apiKey, fetchFn)) ids.add(id)
  }
  cache.set(base, { at: now(), ids })
  return ids
}

/**
 * Opper's OpenAI-v1 list (`/v3/compat/models`) carries only its chat and embedding models; its
 * speech (Voxtral) and decision (clef-flash) models are listed only in Opper's own catalogue
 * `/v3/models` (paginated `{models: [{id}], has_more, next_offset}`). Both checked live
 * 2026-12-16: compat 1277 rows without them, catalogue 1692 rows with them.
 */
const OPPER_COMPAT_SUFFIX = '/v3/compat'
const OPPER_PAGE = 1000

async function opperCatalogueIds(v3Base: string, apiKey: string, fetchFn: FetchFn): Promise<string[]> {
  const ids: string[] = []
  let offset = 0
  for (;;) {
    const url = `${v3Base}/models?offset=${offset}&limit=${OPPER_PAGE}`
    let res: Response
    try {
      res = await fetchFn(url, { headers: { authorization: `Bearer ${apiKey}`, accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) })
    } catch (err) {
      throw new LlmNotConfiguredError(`Could not list Opper's catalogue (${v3Base}/models): ${err instanceof Error ? err.message : String(err)}.`)
    }
    if (!res.ok) throw new LlmNotConfiguredError(`Opper answered ${res.status} to ${v3Base}/models, so its speech and decision models are unknown.`)
    const page = (await res.json().catch(() => null)) as { models?: unknown; has_more?: unknown; next_offset?: unknown } | null
    if (!page || !Array.isArray(page.models)) {
      throw new LlmNotConfiguredError(`Opper's ${v3Base}/models answer has no "models" list.`)
    }
    for (const row of page.models) {
      const id = (row as { id?: unknown } | null)?.id
      if (typeof id === 'string' && id.length > 0) ids.push(id)
    }
    if (page.has_more !== true) return ids
    if (typeof page.next_offset !== 'number' || page.next_offset <= offset) {
      throw new LlmNotConfiguredError(`Opper's ${v3Base}/models paging did not advance (next_offset ${String(page.next_offset)}).`)
    }
    offset = page.next_offset
  }
}
