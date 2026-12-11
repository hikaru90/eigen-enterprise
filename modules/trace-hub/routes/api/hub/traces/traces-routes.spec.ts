import { describe, expect, it, vi } from 'vitest'
import type { HubSpanV1 } from '../../../../../../contracts/sdk/official'
import { InstallRefused, type TraceHubRuntime } from '../../../../http'
import { _deps, DELETE, POST } from './+server'
import { _deps as one, DELETE as deleteOne } from './[batchId]/+server'

const INSTALL = '11111111-1111-4111-8111-111111111111'
const BATCH = '22222222-2222-4222-8222-222222222222'
/** One core tool call as a box sends it (the box's exporter: src/lib/traces/payload.ts). */
const spans: HubSpanV1[] = [
  {
    trace_id: '33333333-3333-4333-8333-333333333333', span_id: '44444444-4444-4444-8444-444444444444', parent_id: null, kind: 'tool_call',
    run_kind: null, tool: 'memory.list_tasks', log_context: null, model: null, provider_kind: null, tokens_in: null, tokens_out: null,
    cost_usd: null, duration_ms: 1, attempt: null, start_offset_ms: 0, outcome: 'ok', error_code: null, audit_class: 'read', via: 'person',
    app_version: '0.5.47', ee_version: null, day: '2026-11-20',
  },
]
const vocabulary = { runKinds: ['upgrade'], errorCodes: ['other'], logContexts: new Set<string>() }

function runtime(active = true, auth: () => Promise<{ installId: string }> = async () => ({ installId: INSTALL })): TraceHubRuntime & { insert: ReturnType<typeof vi.fn>; del: ReturnType<typeof vi.fn> } {
  const insert = vi.fn(async () => 'created' as const)
  const del = vi.fn(async () => 2)
  return {
    insert,
    del,
    active: async () => active,
    deps: async () => ({ store: { insertBatch: insert, deleteInstall: del, deleteBatch: del } as never, authenticate: auth, vocabulary: async () => vocabulary, now: () => Date.now() }),
  }
}

const call = (handler: typeof POST, method: string, body: string, path = '/api/hub/traces', params: Record<string, string> = {}) =>
  handler({ request: new Request(`http://hub.test${path}`, { method, body: body || undefined }), url: new URL(`http://hub.test${path}`), params } as never)

describe('/api/hub/traces (plan/traces-phone-home.md T3)', () => {
  it('answers 404 while the trace-hub module is off, and stores nothing', async () => {
    const r = runtime(false)
    _deps.runtime = r
    expect((await call(POST, 'POST', '{}')).status).toBe(404)
    expect(r.insert).not.toHaveBeenCalled()
  })

  it('201 for a strict signed batch', async () => {
    _deps.runtime = runtime()
    const res = await call(POST, 'POST', JSON.stringify({ v: 1, batch_id: BATCH, spans }))
    expect(res.status).toBe(201)
  })

  it('a bad signature or replay is the Contribute hub’s 401; revoked 403 (its refusal as is)', async () => {
    _deps.runtime = runtime(true, async () => {
      throw new InstallRefused(401, 'unauthorized', 'request not accepted: replay of a request already received')
    })
    expect((await call(POST, 'POST', '{}')).status).toBe(401)
    _deps.runtime = runtime(true, async () => {
      throw new InstallRefused(403, 'forbidden', 'revoked')
    })
    expect((await call(POST, 'POST', '{}')).status).toBe(403)
  })

  it('an extra key is a 400', async () => {
    _deps.runtime = runtime()
    const res = await call(POST, 'POST', JSON.stringify({ v: 1, batch_id: BATCH, spans: [{ ...spans[0], prompt: 'hi' }] }))
    expect(res.status).toBe(400)
  })

  it('DELETE withdraws everything, or one batch', async () => {
    const r = runtime()
    _deps.runtime = r
    one.runtime = r
    expect((await call(DELETE, 'DELETE', '')).status).toBe(200)
    expect((await call(deleteOne, 'DELETE', '', `/api/hub/traces/${BATCH}`, { batchId: BATCH })).status).toBe(200)
    expect(r.del).toHaveBeenCalledTimes(2)
  })
})
