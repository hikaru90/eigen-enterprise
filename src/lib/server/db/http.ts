import { json } from '@sveltejs/kit'
import { POOL_EXHAUSTED_SENTENCE } from './pool-gate'

/** The health check that reads the request pool, not just "process alive" (incident 2026-12-03). */
export const HEALTHZ_PATH = '/healthz'

/** How long /healthz waits for a connection and its `select 1`, together. */
export const HEALTHZ_DEADLINE_MS = 2000

const noStore = { 'cache-control': 'no-store' }

/** 200 { ok: true } when the probe passes within the deadline, 503 { ok: false, reason } otherwise. */
export async function healthzResponse(
  probe: (timeoutMs: number) => Promise<void> = async (timeoutMs) =>
    (await import('./index')).probeRequestPool(timeoutMs),
): Promise<Response> {
  try {
    await probe(HEALTHZ_DEADLINE_MS)
    return json({ ok: true }, { headers: noStore })
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    return json({ ok: false, reason }, { status: 503, headers: noStore })
  }
}

/**
 * The 503 a request gets when no database connection came free within the acquire deadline: the
 * plain sentence, as JSON for API callers and as text for a page. Retry-After tells clients when.
 */
export function poolExhaustedResponse(event: { url: URL; request: Request }): Response {
  const headers = { ...noStore, 'retry-after': '5' }
  const wantsJson =
    event.url.pathname.startsWith('/api/') ||
    (event.request.headers.get('accept') ?? '').includes('application/json')
  if (wantsJson)
    return json({ error: POOL_EXHAUSTED_SENTENCE, code: 'overloaded' }, { status: 503, headers })
  return new Response(POOL_EXHAUSTED_SENTENCE, {
    status: 503,
    headers: { ...headers, 'content-type': 'text/plain; charset=utf-8' },
  })
}
