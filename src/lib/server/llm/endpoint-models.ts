import type { OwnModel } from '$lib/ai/own-models'
import { LlmNotConfiguredError } from './errors'
import type { ModelSlot } from './model-pool'
import { isOpperBase } from './opper'

/**
 * The model ids the company's own endpoint serves (bring your own key, Settings → AI provider →
 * Advanced). Keys are interchangeable: every endpoint speaks OpenAI v1, so its model names come
 * from the endpoint itself — `GET {baseUrl}/models` (Opper's compat base
 * https://api.opper.ai/v3/compat, any gateway of your own). A pool model runs there under whichever of its route ids the list names (exact ids,
 * model-pool.ts {@link endpointRouteFor}). One exception, Opper: its v1 list omits speech and
 * decision models, so an Opper compat base also reads its catalogue ({@link opperCatalogueIds}).
 *
 * A list that says what its models put out (`architecture.output_modalities`, as OpenRouter's does) is
 * asked again for all of them, and each model carries the categories it is listed under.
 *
 * Cached per base URL and key (in memory) for {@link ENDPOINT_MODELS_TTL_MS}; a failed lookup is never cached and
 * fails loud (LlmNotConfiguredError). The key goes only in the Authorization header, never in a
 * message or log.
 */

export const ENDPOINT_MODELS_TTL_MS = 10 * 60 * 1000
const TIMEOUT_MS = 10_000

type FetchFn = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<Response>

type EndpointList = { ids: ReadonlySet<string>; models: OwnModel[] }

const cache = new Map<string, { at: number; list: EndpointList }>()

export function resetEndpointModelsCache(): void {
  cache.clear()
}

function normalizedBase(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '')
}

/** The category each listed output modality fills. */
const MODALITY_SLOT: Readonly<Record<string, ModelSlot>> = {
  text: 'chat',
  decisions: 'decision',
  embeddings: 'embedding',
  transcription: 'stt',
  speech: 'tts',
}

type ListRow = { id?: unknown; architecture?: { output_modalities?: unknown } | null; supported_voices?: unknown }

function modalities(row: ListRow | null): string[] | null {
  const out = row?.architecture?.output_modalities
  return Array.isArray(out) ? out.filter((m): m is string => typeof m === 'string') : null
}

function ownModel(row: ListRow | null): OwnModel | null {
  if (typeof row?.id !== 'string' || row.id.length === 0) return null
  const listed = modalities(row)
  const kinds = listed ? listed.flatMap((m) => (MODALITY_SLOT[m] ? [MODALITY_SLOT[m]] : [])) : null
  const voices = Array.isArray(row.supported_voices) ? row.supported_voices.filter((v): v is string => typeof v === 'string') : []
  return { id: row.id, kinds, voices, chat: kinds === null || kinds.includes('chat') }
}

/** The model ids the endpoint lists. */
export async function endpointModelIds(endpoint: { baseUrl: string; apiKey: string }, fetchFn?: FetchFn, now?: () => number): Promise<ReadonlySet<string>> {
  return (await endpointList(endpoint, fetchFn, now)).ids
}

/** The endpoint's models with what its list says about them. */
export async function endpointModels(endpoint: { baseUrl: string; apiKey: string }, fetchFn?: FetchFn, now?: () => number): Promise<OwnModel[]> {
  return (await endpointList(endpoint, fetchFn, now)).models
}

async function endpointList(
  endpoint: { baseUrl: string; apiKey: string },
  fetchFn: FetchFn = (url, init) => fetch(url, init),
  now: () => number = Date.now,
): Promise<EndpointList> {
  const base = normalizedBase(endpoint.baseUrl)
  if (!base) throw new LlmNotConfiguredError('The company endpoint has no URL. Save one under Settings → AI provider → Advanced.')
  // By key too: another key may see other models, and a wrong one must not pass on an earlier key's list.
  const cacheKey = `${base}\n${endpoint.apiKey}`
  const hit = cache.get(cacheKey)
  if (hit && now() - hit.at < ENDPOINT_MODELS_TTL_MS) return hit.list

  let rows = await listRows(`${base}/models`, endpoint.apiKey, fetchFn)
  if (rows.some((row) => modalities(row) !== null)) {
    rows = await listRows(`${base}/models?output_modalities=all`, endpoint.apiKey, fetchFn)
  }
  const models = new Map<string, OwnModel>()
  for (const row of rows) {
    const model = ownModel(row)
    if (model) models.set(model.id, model)
  }
  if (isOpperBase(base)) {
    // Opper's catalogue adds what its v1 list leaves out: models served through Opper's own APIs, not as chat.
    for (const id of await opperCatalogueIds(base.slice(0, -'/compat'.length), endpoint.apiKey, fetchFn)) {
      if (!models.has(id)) models.set(id, { id, kinds: null, voices: [], chat: false })
    }
  }
  const list: EndpointList = { ids: new Set(models.keys()), models: [...models.values()] }
  cache.set(cacheKey, { at: now(), list })
  return list
}

async function listRows(url: string, apiKey: string, fetchFn: FetchFn): Promise<Array<ListRow | null>> {
  let res: Response
  try {
    res = await fetchFn(url, {
      headers: { authorization: `Bearer ${apiKey}`, accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch (err) {
    throw new LlmNotConfiguredError(
      `Could not list the models of the company endpoint (${url}): ${err instanceof Error ? err.message : String(err)}.`,
    )
  }
  if (!res.ok) {
    throw new LlmNotConfiguredError(`The company endpoint answered ${res.status} to ${url}, so its models are unknown.`)
  }
  const body = (await res.json().catch(() => null)) as { data?: unknown } | null
  if (!body || !Array.isArray(body.data)) {
    throw new LlmNotConfiguredError(`The company endpoint's ${url} answer has no "data" list (OpenAI v1 models format).`)
  }
  return body.data as Array<ListRow | null>
}

/**
 * Opper's OpenAI-v1 list (`/v3/compat/models`) carries only its chat and embedding models; its
 * speech (Voxtral) and decision (clef-flash) models are listed only in Opper's own catalogue
 * `/v3/models` (paginated `{models: [{id}], has_more, next_offset}`). Both checked live
 * 2026-12-16: compat 1277 rows without them, catalogue 1692 rows with them.
 */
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
