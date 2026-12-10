import { describe, expect, it } from 'vitest'
import { V1Error } from './http'
import { bodyHash, canonicalJson, idempotent, IDEMPOTENCY_WINDOW_MS, memoryIdempotencyStore } from './idempotency'

/** Owlery's idempotency-service tests, on the v1 flow that uses it. */
describe('Idempotency-Key (v1 API)', () => {
  const route = 'POST /api/v1/emails'
  const ok = (id: string) => async () => ({ status: 200, body: { id, status: 'sent' } })

  it('without a key it simply runs every time', async () => {
    const store = memoryIdempotencyStore()
    let runs = 0
    const run = async () => ({ status: 200, body: { n: ++runs } })
    await idempotent(store, { keyId: 'k1', idempotencyKey: null, route, body: {} }, run)
    await idempotent(store, { keyId: 'k1', idempotencyKey: null, route, body: {} }, run)
    expect(runs).toBe(2)
    expect(store.records.size).toBe(0)
  })

  it('round-trips the first answer: the same key and body replays it without running again', async () => {
    const store = memoryIdempotencyStore()
    let runs = 0
    const run = async () => ({ status: 200, body: { id: `m${++runs}`, status: 'sent' } })
    const first = await idempotent(store, { keyId: 'k1', idempotencyKey: 'req-1', route, body: { to: 'a@x.co' } }, run)
    const again = await idempotent(store, { keyId: 'k1', idempotencyKey: 'req-1', route, body: { to: 'a@x.co' } }, run)
    expect(first).toEqual({ status: 200, body: { id: 'm1', status: 'sent' }, replayed: false })
    expect(again).toEqual({ status: 200, body: { id: 'm1', status: 'sent' }, replayed: true })
    expect(runs).toBe(1)
  })

  it('the same key with another body is a 409 (first write wins)', async () => {
    const store = memoryIdempotencyStore()
    await idempotent(store, { keyId: 'k1', idempotencyKey: 'dup', route, body: { to: 'a@x.co' } }, ok('m1'))
    await expect(idempotent(store, { keyId: 'k1', idempotencyKey: 'dup', route, body: { to: 'b@x.co' } }, ok('m2'))).rejects.toMatchObject({
      status: 409,
      code: 'IDEMPOTENCY_CONFLICT',
    })
  })

  it('keys are scoped to the API key', async () => {
    const store = memoryIdempotencyStore()
    await idempotent(store, { keyId: 'k1', idempotencyKey: 'shared', route, body: {} }, ok('m1'))
    const other = await idempotent(store, { keyId: 'k2', idempotencyKey: 'shared', route, body: {} }, ok('m2'))
    expect(other).toMatchObject({ body: { id: 'm2' }, replayed: false })
  })

  it('a retry while the first call still runs is a 409', async () => {
    const store = memoryIdempotencyStore()
    let release!: () => void
    const slow = idempotent(store, { keyId: 'k1', idempotencyKey: 'slow', route, body: {} }, () => new Promise((r) => (release = () => r({ status: 200, body: {} }))))
    await expect(idempotent(store, { keyId: 'k1', idempotencyKey: 'slow', route, body: {} }, ok('m'))).rejects.toMatchObject({ status: 409 })
    release()
    await slow
  })

  it('a refused request (4xx) is replayed; a failure (5xx or a crash) frees the key for a retry', async () => {
    const store = memoryIdempotencyStore()
    const refuse = async (): Promise<never> => {
      throw new V1Error(422, 'Missing variables: firstName', 'TEMPLATE_INVALID')
    }
    await expect(idempotent(store, { keyId: 'k1', idempotencyKey: 'r', route, body: {} }, refuse)).rejects.toThrow(V1Error)
    await expect(idempotent(store, { keyId: 'k1', idempotencyKey: 'r', route, body: {} }, ok('m'))).resolves.toMatchObject({
      status: 422,
      body: { error: { code: 'TEMPLATE_INVALID' } },
      replayed: true,
    })
    await expect(idempotent(store, { keyId: 'k1', idempotencyKey: 'f', route, body: {} }, async () => ({ status: 502, body: {} }))).resolves.toMatchObject({ status: 502 })
    await expect(idempotent(store, { keyId: 'k1', idempotencyKey: 'f', route, body: {} }, ok('m3'))).resolves.toMatchObject({ body: { id: 'm3' }, replayed: false })
    await expect(
      idempotent(store, { keyId: 'k1', idempotencyKey: 'c', route, body: {} }, async () => {
        throw new Error('boom')
      }),
    ).rejects.toThrow('boom')
    await expect(idempotent(store, { keyId: 'k1', idempotencyKey: 'c', route, body: {} }, ok('m4'))).resolves.toMatchObject({ replayed: false })
  })

  it('an answer older than 24 hours is forgotten', async () => {
    const store = memoryIdempotencyStore()
    const t0 = new Date('2026-12-10T10:00:00Z')
    await idempotent(store, { keyId: 'k1', idempotencyKey: 'old', route, body: {}, now: t0 }, ok('m1'))
    const later = new Date(t0.getTime() + IDEMPOTENCY_WINDOW_MS + 1)
    await expect(idempotent(store, { keyId: 'k1', idempotencyKey: 'old', route, body: {}, now: later }, ok('m2'))).resolves.toMatchObject({
      body: { id: 'm2' },
      replayed: false,
    })
  })

  it('refuses an empty or over-long key', async () => {
    const store = memoryIdempotencyStore()
    await expect(idempotent(store, { keyId: 'k1', idempotencyKey: '  ', route, body: {} }, ok('m'))).rejects.toMatchObject({ status: 400 })
    await expect(idempotent(store, { keyId: 'k1', idempotencyKey: 'x'.repeat(257), route, body: {} }, ok('m'))).rejects.toMatchObject({ status: 400 })
  })

  it('hashes bodies independent of key order, per route', () => {
    expect(canonicalJson({ b: 1, a: [{ y: 2, x: 1 }] })).toBe('{"a":[{"x":1,"y":2}],"b":1}')
    expect(bodyHash(route, { a: 1, b: 2 })).toBe(bodyHash(route, { b: 2, a: 1 }))
    expect(bodyHash(route, { a: 1 })).not.toBe(bodyHash('POST /api/v1/emails/batch', { a: 1 }))
  })
})
