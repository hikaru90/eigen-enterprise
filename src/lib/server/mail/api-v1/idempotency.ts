import { createHash } from 'node:crypto'
import { V1Error } from './http'

/**
 * Idempotency-Key for the v1 API (Owlery's idempotency-service): the first
 * answer per (API key, Idempotency-Key) is stored and replayed for 24 hours,
 * so a client that retries after a timeout never sends twice. Stricter than
 * Owlery where it matters: the same Idempotency-Key with another body is a 409
 * (Owlery replayed the first answer), and so is a retry while the first call
 * still runs. A failed first call (5xx) leaves no record, so a retry can run.
 */

export const IDEMPOTENCY_WINDOW_MS = 24 * 60 * 60 * 1000

export type IdempotencyRecord = {
  id: string
  bodyHash: string
  route: string
  status: 'pending' | 'done'
  responseStatus: number | null
  response: unknown
}

export type IdempotencyStore = {
  /** Reserve the key (pending); the existing record when one younger than 24h is there (an older one is replaced). */
  claim(input: { keyId: string; idempotencyKey: string; route: string; bodyHash: string; now: Date }): Promise<{ kind: 'claimed'; id: string } | { kind: 'existing'; record: IdempotencyRecord }>
  finish(id: string, responseStatus: number, response: unknown): Promise<void>
  release(id: string): Promise<void>
}

/** JSON with sorted object keys: the same body hashes the same however its keys were ordered. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`)
      .join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

export function bodyHash(route: string, body: unknown): string {
  return createHash('sha256').update(`${route}\n${canonicalJson(body)}`).digest('hex')
}

export type IdempotentResult = { status: number; body: unknown; replayed: boolean }

/**
 * Runs `run` once per Idempotency-Key. Without a key it simply runs. A V1Error
 * thrown by `run` (a 4xx) is stored and replayed like any answer; anything
 * else (or a 5xx) releases the key.
 */
export async function idempotent(
  store: IdempotencyStore,
  input: { keyId: string; idempotencyKey: string | null; route: string; body: unknown; now?: Date },
  run: () => Promise<{ status: number; body: unknown }>,
): Promise<IdempotentResult> {
  const idem = input.idempotencyKey?.trim() ?? ''
  if (!input.idempotencyKey) return { ...(await run()), replayed: false }
  if (idem.length < 1 || idem.length > 256) throw new V1Error(400, 'Idempotency-Key must be 1 to 256 characters.', 'BAD_REQUEST')
  const hash = bodyHash(input.route, input.body)
  const claim = await store.claim({ keyId: input.keyId, idempotencyKey: idem, route: input.route, bodyHash: hash, now: input.now ?? new Date() })
  if (claim.kind === 'existing') {
    const r = claim.record
    if (r.bodyHash !== hash) throw new V1Error(409, 'This Idempotency-Key was already used with a different request.', 'IDEMPOTENCY_CONFLICT')
    if (r.status === 'pending') throw new V1Error(409, 'A request with this Idempotency-Key is still in progress. Retry in a few seconds.', 'IDEMPOTENCY_CONFLICT')
    return { status: r.responseStatus ?? 200, body: r.response, replayed: true }
  }
  let out: { status: number; body: unknown }
  try {
    out = await run()
  } catch (err) {
    if (err instanceof V1Error && err.status < 500) {
      const body = { error: { message: err.message, code: err.code, ...(err.details !== undefined ? { details: err.details } : {}) } }
      await store.finish(claim.id, err.status, body)
      throw err
    }
    await store.release(claim.id)
    throw err
  }
  if (out.status >= 500) await store.release(claim.id)
  else await store.finish(claim.id, out.status, out.body)
  return { ...out, replayed: false }
}

/** In process memory: the spec's store (the app uses dbIdempotencyStore). */
export function memoryIdempotencyStore(): IdempotencyStore & { records: Map<string, IdempotencyRecord & { keyId: string; idempotencyKey: string; createdAt: Date }> } {
  const records = new Map<string, IdempotencyRecord & { keyId: string; idempotencyKey: string; createdAt: Date }>()
  let n = 0
  return {
    records,
    async claim({ keyId, idempotencyKey, route, bodyHash: hash, now }) {
      const k = `${keyId}\n${idempotencyKey}`
      const existing = records.get(k)
      if (existing && now.getTime() - existing.createdAt.getTime() < IDEMPOTENCY_WINDOW_MS) return { kind: 'existing', record: existing }
      const id = `idem-${++n}`
      records.set(k, { id, keyId, idempotencyKey, route, bodyHash: hash, status: 'pending', responseStatus: null, response: null, createdAt: now })
      return { kind: 'claimed', id }
    },
    async finish(id, responseStatus, response) {
      for (const r of records.values()) if (r.id === id) Object.assign(r, { status: 'done', responseStatus, response })
    },
    async release(id) {
      for (const [k, r] of records) if (r.id === id) records.delete(k)
    },
  }
}

/** Postgres (mail_api_idempotency): a retry after a restart still never sends twice. */
export function dbIdempotencyStore(): IdempotencyStore {
  const load = async () => {
    const [{ and, eq, lt }, { getDb }, { mailApiIdempotency }] = await Promise.all([
      import('drizzle-orm'),
      import('$lib/server/db'),
      import('$lib/server/db/mail-api.schema'),
    ])
    return { and, eq, lt, db: getDb(), t: mailApiIdempotency }
  }
  return {
    async claim({ keyId, idempotencyKey, route, bodyHash: hash, now }) {
      const { and, eq, lt, db, t } = await load()
      const mine = and(eq(t.keyId, keyId), eq(t.idempotencyKey, idempotencyKey))
      await db.delete(t).where(and(mine, lt(t.createdAt, new Date(now.getTime() - IDEMPOTENCY_WINDOW_MS))))
      const [inserted] = await db
        .insert(t)
        .values({ keyId, idempotencyKey, route, bodyHash: hash, status: 'pending' })
        .onConflictDoNothing()
        .returning({ id: t.id })
      if (inserted) return { kind: 'claimed', id: inserted.id }
      const [row] = await db.select().from(t).where(mine).limit(1)
      if (!row) throw new Error('mail_api_idempotency: conflicting row vanished during claim')
      return {
        kind: 'existing',
        record: { id: row.id, bodyHash: row.bodyHash, route: row.route, status: row.status, responseStatus: row.responseStatus, response: row.response },
      }
    },
    async finish(id, responseStatus, response) {
      const { eq, db, t } = await load()
      await db.update(t).set({ status: 'done', responseStatus, response }).where(eq(t.id, id))
    },
    async release(id) {
      const { eq, db, t } = await load()
      await db.delete(t).where(eq(t.id, id))
    },
  }
}
