import type { AiTaskId } from '$lib/ai-usage/tasks'
import { LlmHttpError } from './errors'

/**
 * Linkup search (https://docs.linkup.so, `POST https://api.linkup.so/v1/search`, Bearer key): the web
 * search eigenInference rents when its provider (Opper) offers none (owner, 2026-12-07: replaces
 * Linkup). Depth `standard` with a sourced answer; Linkup reports no price per call, so each search
 * is costed at {@link LINKUP_SEARCH_USD} (its list price, checked 2026-12-07; errors are free) and
 * written to the cost ledger like every eigenInference call. The key is never logged.
 *
 * Where a query is processed is not a request parameter: by default Linkup spreads queries over the
 * US, EU, Canada and APAC. EU-only processing is an agreement on the Linkup account.
 */
export const LINKUP_SEARCH_URL = 'https://api.linkup.so/v1/search'
export const LINKUP_GATEWAY_HOST = 'api.linkup.so'
/** The `model` a Linkup search's cost row names (depth standard). */
export const LINKUP_MODEL = 'linkup/search-standard'
/** USD per standard search with a sourced answer. */
export const LINKUP_SEARCH_USD = 0.006

const LINKUP_TIMEOUT_MS = 20_000

export type LinkupLogEntry = {
  provider: string
  gatewayHost: string
  operation: string
  task: AiTaskId
  model: string
  baseCostUsd: number
  context: string
  errorMessage?: string
  durationMs: number
  attempt: number
  outcome: 'ok' | 'error'
}

export type LinkupDeps = {
  fetch: typeof fetch
  now: () => number
  logCall: (userId: string, entry: LinkupLogEntry) => Promise<void>
  /** Overridable for tests (fake HTTP server); live = {@link LINKUP_SEARCH_URL}. */
  url?: string
}

export async function linkupSearch(
  input: { userId: string; apiKey: string; query: string; maxResults: number; provider: string },
  deps: LinkupDeps,
): Promise<{ answer: string; results: Array<{ title: string; url: string; snippet: string }> }> {
  const started = deps.now()
  const base = {
    provider: input.provider,
    gatewayHost: LINKUP_GATEWAY_HOST,
    task: 'assistant.web_search' as const,
    model: LINKUP_MODEL,
    context: `web.search max_results=${input.maxResults}`,
    attempt: 1,
  }
  try {
    const ac = new AbortController()
    const timer = setTimeout(() => ac.abort(new Error(`Linkup search timed out after ${LINKUP_TIMEOUT_MS}ms`)), LINKUP_TIMEOUT_MS)
    let res: Response
    try {
      res = await deps.fetch(deps.url ?? LINKUP_SEARCH_URL, {
        method: 'POST',
        signal: ac.signal,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${input.apiKey}` },
        body: JSON.stringify({ q: input.query, depth: 'standard', outputType: 'sourcedAnswer', maxResults: input.maxResults }),
      })
    } finally {
      clearTimeout(timer)
    }
    const text = await res.text()
    if (!res.ok) throw new LlmHttpError(res.status, `Linkup search failed: ${text.slice(0, 300)}`)
    const json = parseJson(text)
    const out = parseResponse(json)
    await deps.logCall(input.userId, { ...base, operation: 'web.search.linkup.success', outcome: 'ok', baseCostUsd: LINKUP_SEARCH_USD, durationMs: deps.now() - started })
    return out
  } catch (err) {
    await deps.logCall(input.userId, {
      ...base,
      operation: 'web.search.linkup.error',
      outcome: 'error',
      baseCostUsd: 0,
      errorMessage: err instanceof Error ? err.message : String(err),
      durationMs: deps.now() - started,
    })
    throw err
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    throw new Error('The Linkup response is not JSON.')
  }
}

function parseResponse(json: unknown): { answer: string; results: Array<{ title: string; url: string; snippet: string }> } {
  const body = json as { answer?: unknown; sources?: unknown }
  if (typeof body?.answer !== 'string') throw new Error('The Linkup response is missing answer (string).')
  if (!Array.isArray(body.sources)) throw new Error('The Linkup response is missing sources (array).')
  const seen = new Set<string>()
  const results: Array<{ title: string; url: string; snippet: string }> = []
  for (const r of body.sources as Array<{ url?: unknown; name?: unknown; snippet?: unknown }>) {
    if (typeof r?.url !== 'string' || seen.has(r.url)) continue
    seen.add(r.url)
    results.push({ url: r.url, title: typeof r.name === 'string' ? r.name : '', snippet: typeof r.snippet === 'string' ? r.snippet : '' })
  }
  return { answer: body.answer.trim(), results }
}
