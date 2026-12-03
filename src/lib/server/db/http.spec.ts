import { describe, expect, it, vi } from 'vitest'
import { HEALTHZ_DEADLINE_MS, healthzResponse, poolExhaustedResponse } from './http'
import { POOL_EXHAUSTED_SENTENCE, PoolExhaustedError } from './pool-gate'

describe('GET /healthz answer', () => {
  it('is 200 { ok: true } when the request pool serves within 2 s', async () => {
    const probe = vi.fn(async () => {})
    const res = await healthzResponse(probe)
    expect(probe).toHaveBeenCalledWith(HEALTHZ_DEADLINE_MS)
    expect(HEALTHZ_DEADLINE_MS).toBe(2000)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(await res.json()).toEqual({ ok: true })
  })

  it('is 503 { ok: false, reason } when no connection comes free (or the database fails)', async () => {
    const err = new PoolExhaustedError({ pool: 'request', size: 10, inUse: 10, waiting: 4, waitedMs: 2000 })
    const res = await healthzResponse(async () => {
      throw err
    })
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ ok: false, reason: err.message })
    expect(err.message).toBe(
      'no request database connection came free within 2000 ms (pool size 10, 10 in use, 4 waiting)',
    )
  })
})

describe('poolExhaustedResponse (HTTP 503, the plain sentence)', () => {
  const event = (path: string, accept = 'text/html') => ({
    url: new URL(`http://localhost${path}`),
    request: new Request(`http://localhost${path}`, { headers: { accept } }),
  })

  it('a page gets the sentence as text, with Retry-After', async () => {
    const res = poolExhaustedResponse(event('/drive'))
    expect(res.status).toBe(503)
    expect(res.headers.get('retry-after')).toBe('5')
    expect(await res.text()).toBe('The company app is overloaded right now; try again in a moment.')
  })

  it('an API caller gets it as JSON', async () => {
    for (const e of [event('/api/drive/upload'), event('/drive', 'application/json')]) {
      const res = poolExhaustedResponse(e)
      expect(res.status).toBe(503)
      expect(await res.json()).toEqual({ error: POOL_EXHAUSTED_SENTENCE, code: 'overloaded' })
    }
  })
})
