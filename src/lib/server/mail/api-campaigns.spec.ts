import { describe, expect, it, vi } from 'vitest'
import type { CampaignView } from '../../../../modules/email/platform/campaigns/service'
import { CampaignError, CampaignNotFoundError } from '../../../../modules/email/platform/campaigns/service'
import { handleCampaignApi, type CampaignApiDeps, type CampaignApiService, type CampaignIdempotencyStore } from './api-campaigns'
import { createMemoryRateLimiter } from './api-send'

const ID = '0b9e4c1e-0000-4000-8000-000000000001'
const TEMPLATE = '0b9e4c1e-0000-4000-8000-0000000000aa'
const LIST = '0b9e4c1e-0000-4000-8000-0000000000bb'
const key = { id: 'k1', name: 'shop' }

function view(over: Partial<CampaignView> = {}): CampaignView {
  const at = new Date('2026-12-10T12:00:00Z')
  return {
    id: ID,
    name: 'December',
    status: 'draft',
    templateId: TEMPLATE,
    fromAddress: null,
    replyTo: null,
    subject: null,
    preheader: null,
    scheduledAt: null,
    batchSize: 500,
    batchWindowMinutes: 0,
    sendRate: 10,
    nextBatchAt: null,
    leaseUntil: null,
    startedAt: null,
    finishedAt: null,
    pausedReason: null,
    createdVia: 'api',
    apiKeyId: null,
    createdBy: 'u1',
    createdAt: at,
    updatedAt: at,
    lists: [{ id: LIST, name: 'Newsletter' }],
    templateName: 'News',
    stats: { total: 3, pending: 0, sent: 0, delivered: 0, opened: 0, clicked: 0, bounced: 0, hardBounced: 0, complained: 0, unsubscribed: 0, suppressed: 0, skipped: 0, failed: 0 },
    ...over,
  }
}

function memoryIdempotency(): CampaignIdempotencyStore & { rows: Map<string, { id: string; requestHash: string; status: 'pending' | 'done'; responseStatus: number | null; response: Record<string, unknown> | null }> } {
  const rows = new Map<string, { id: string; requestHash: string; status: 'pending' | 'done'; responseStatus: number | null; response: Record<string, unknown> | null }>()
  let n = 0
  return {
    rows,
    async claim({ keyId, idempotencyKey, requestHash }) {
      const k = `${keyId}:${idempotencyKey}`
      const row = rows.get(k)
      if (row) return { kind: 'existing', ...row }
      const id = `idem-${++n}`
      rows.set(k, { id, requestHash, status: 'pending', responseStatus: null, response: null })
      return { kind: 'claimed', id }
    },
    async finish(id, responseStatus, response) {
      for (const r of rows.values()) if (r.id === id) Object.assign(r, { status: 'done', responseStatus, response })
    },
    async release(id) {
      for (const [k, r] of rows) if (r.id === id) rows.delete(k)
    },
  }
}

function setup(over: Partial<CampaignApiService> = {}, deps: Partial<CampaignApiDeps> = {}) {
  const service = {
    list: vi.fn(async () => [view()]),
    get: vi.fn(async () => view()),
    create: vi.fn(async () => view()),
    update: vi.fn(async () => view()),
    delete: vi.fn(async () => undefined),
    schedule: vi.fn(async () => view({ status: 'scheduled' })),
    pause: vi.fn(async () => view({ status: 'paused' })),
    resume: vi.fn(async () => view({ status: 'running' })),
    recipients: vi.fn(async () => []),
    ...over,
  } as unknown as CampaignApiService & Record<string, ReturnType<typeof vi.fn>>
  const audit = vi.fn(async () => {})
  const idempotency = memoryIdempotency()
  const d: CampaignApiDeps = {
    campaigns: async () => service,
    scopes: async () => ({ mailSend: true, mailManage: true, mailDomain: null }),
    isAdmin: async () => true,
    idempotency,
    limiter: createMemoryRateLimiter({ limit: 100, windowMs: 60_000 }),
    audit,
    ...deps,
  }
  const call = (action: Parameters<typeof handleCampaignApi>[1]['action'], extra: { id?: string; body?: unknown; query?: string } = {}) =>
    handleCampaignApi(d, {
      apiKey: key,
      principalId: 'u1',
      action,
      ...(extra.id ? { id: extra.id } : {}),
      ...(extra.body !== undefined ? { body: extra.body } : {}),
      query: new URLSearchParams(extra.query ?? ''),
    })
  return { service, audit, idempotency, call, deps: d }
}

describe('the public campaign API (Owlery /api/v1/campaigns on /api/mail/campaigns)', () => {
  it('needs a key of the owner or an admin with "Can send mail" and "Can manage mail" (Owlery FULL)', async () => {
    const { deps } = setup({}, { scopes: async () => ({ mailSend: true, mailManage: false, mailDomain: null }) })
    expect(await handleCampaignApi(deps, { apiKey: null, principalId: 'u1', action: 'list' })).toMatchObject({ status: 401 })
    expect(await handleCampaignApi(deps, { apiKey: key, principalId: 'u1', action: 'list' })).toMatchObject({ status: 403, body: { error: 'forbidden' } })
    const sendOnly = setup({}, { scopes: async () => ({ mailSend: false, mailManage: true, mailDomain: null }) })
    expect(await sendOnly.call('list')).toMatchObject({ status: 403, body: { error: 'forbidden' } })
    const member = setup({}, { isAdmin: async () => false })
    expect(await member.call('list')).toMatchObject({ status: 403, body: { error: 'forbidden' } })
  })

  it('a key limited to one sender domain runs only campaigns sent from it', async () => {
    const limited = { scopes: async () => ({ mailSend: true, mailManage: true, mailDomain: 'kindred.com' }) }
    const { call } = setup({ get: vi.fn(async () => view({ fromAddress: 'news@other.com' })) }, limited)
    expect(await call('create', { body: { name: 'December' } })).toMatchObject({ status: 403, body: { error: 'domain_restricted' } })
    expect(await call('create', { body: { name: 'December', from: 'news@other.com' } })).toMatchObject({ status: 403, body: { error: 'domain_restricted' } })
    expect(await call('get', { id: ID })).toMatchObject({ status: 404, body: { error: 'campaign_not_found' } })
    const own = setup({ get: vi.fn(async () => view({ fromAddress: 'news@kindred.com' })) }, limited)
    expect(await own.call('get', { id: ID })).toMatchObject({ status: 200 })
    expect(await own.call('create', { body: { name: 'December', from: 'news@kindred.com' } })).toMatchObject({ status: 200 })
  })

  it('lists with limit and before; a bad query is a 400 naming the field', async () => {
    const { call, service } = setup()
    const out = await call('list', { query: 'limit=5&before=2026-12-01T00:00:00Z' })
    expect(out.status).toBe(200)
    expect(out.body).toMatchObject({ data: [{ id: ID, name: 'December', lists: [{ id: LIST }], stats: { total: 3 } }] })
    expect(service.list).toHaveBeenCalledWith({ limit: 5, before: new Date('2026-12-01T00:00:00Z') })
    expect(await call('list', { query: 'limit=500' })).toMatchObject({ status: 400, body: { error: 'invalid_request', fields: { limit: expect.any(String) } } })
  })

  it('creates a draft as the key’s owner, via the API, with the key recorded (Owlery: isApi)', async () => {
    const { call, service, audit } = setup()
    const out = await call('create', { body: { name: 'December', templateId: TEMPLATE, listIds: [LIST], preheader: 'Hi' } })
    expect(out).toMatchObject({ status: 200, body: { id: ID, status: 'draft' } })
    expect(service.create).toHaveBeenCalledWith(
      { name: 'December', templateId: TEMPLATE, listIds: [LIST], preheader: 'Hi' },
      { principalId: 'u1', via: 'api', apiKeyId: 'k1' },
    )
    expect(service.schedule).not.toHaveBeenCalled()
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'create', ok: true, campaignId: ID, activity: 'Created a campaign (via key shop)' }))
  })

  it('sendNow and scheduledAt start it at once (Owlery: create then scheduleCampaign)', async () => {
    const { call, service } = setup()
    expect(await call('create', { body: { name: 'Now', sendNow: true } })).toMatchObject({ status: 200, body: { status: 'scheduled' } })
    expect(service.schedule).toHaveBeenLastCalledWith(ID, null, { principalId: 'u1' })
    const at = new Date(Date.now() + 3_600_000).toISOString()
    await call('create', { body: { name: 'Later', scheduledAt: at } })
    expect(service.schedule).toHaveBeenLastCalledWith(ID, new Date(at), { principalId: 'u1' })
    expect(await call('create', { body: { name: 'Both', sendNow: true, scheduledAt: at } })).toMatchObject({ status: 400 })
  })

  it('a create that cannot start keeps the draft and says why (422)', async () => {
    const { call } = setup({ schedule: vi.fn(async () => Promise.reject(new CampaignError('The email has no unsubscribe link.'))) })
    const out = await call('create', { body: { name: 'Now', sendNow: true } })
    expect(out).toMatchObject({ status: 422, body: { error: 'invalid_campaign', message: 'The email has no unsubscribe link.', campaign: { id: ID } } })
  })

  it('rejects unknown fields and a bad body', async () => {
    const { call } = setup()
    expect(await call('create', { body: { name: 'x', contactBookId: LIST } })).toMatchObject({ status: 400, body: { fields: { contactBookId: 'unknown field' } } })
    expect(await call('update', { id: ID, body: { sendRate: 1000 } })).toMatchObject({ status: 400, body: { fields: { sendRate: expect.any(String) } } })
  })

  it('maps an unknown campaign to 404 and what a campaign lacks to 422', async () => {
    const { call } = setup({
      get: vi.fn(async () => Promise.reject(new CampaignNotFoundError())),
      pause: vi.fn(async () => Promise.reject(new CampaignError('Only a scheduled or sending campaign can be paused.'))),
    })
    expect(await call('get', { id: ID })).toMatchObject({ status: 404, body: { error: 'campaign_not_found' } })
    expect(await call('pause', { id: ID })).toMatchObject({ status: 422, body: { message: 'Only a scheduled or sending campaign can be paused.' } })
  })

  it('updates, schedules (with Owlery’s batchSize), pauses, resumes, deletes and reads recipients', async () => {
    const { call, service } = setup()
    await call('update', { id: ID, body: { subject: null, batchWindowMinutes: 5 } })
    expect(service.update).toHaveBeenCalledWith(ID, { subject: null, batchWindowMinutes: 5 }, { principalId: 'u1' })
    await call('schedule', { id: ID, body: { batchSize: 100 } })
    expect(service.update).toHaveBeenLastCalledWith(ID, { batchSize: 100 }, { principalId: 'u1' })
    expect(service.schedule).toHaveBeenLastCalledWith(ID, null, { principalId: 'u1' })
    expect(await call('pause', { id: ID })).toMatchObject({ body: { status: 'paused' } })
    expect(await call('resume', { id: ID })).toMatchObject({ body: { status: 'running' } })
    expect(await call('delete', { id: ID })).toMatchObject({ status: 200, body: { id: ID, removed: true } })
    expect(await call('recipients', { id: ID, query: 'status=failed&limit=10' })).toMatchObject({ status: 200, body: { data: [] } })
    expect(service.recipients).toHaveBeenCalledWith(ID, { limit: 10, status: 'failed' })
  })

  it('an idempotencyKey replays the first answer for 24 h and never creates twice; another request under it is 409', async () => {
    const { call, service } = setup()
    const body = { name: 'Once', sendNow: true, idempotencyKey: 'dec-1' }
    const first = await call('create', { body })
    const again = await call('create', { body: { ...body } })
    expect(service.create).toHaveBeenCalledTimes(1)
    expect(again).toMatchObject({ status: 200, body: { id: ID, replayed: true } })
    expect(first.body).not.toHaveProperty('replayed')
    expect(await call('create', { body: { ...body, name: 'Other' } })).toMatchObject({ status: 409, body: { error: 'idempotency_conflict' } })
  })

  it('a request that throws frees its idempotencyKey for the retry', async () => {
    const { call, idempotency } = setup({ create: vi.fn(async () => Promise.reject(new Error('database down'))) })
    await expect(call('create', { body: { name: 'x', idempotencyKey: 'k' } })).rejects.toThrow('database down')
    expect(idempotency.rows.size).toBe(0)
  })

  it('rate-limits per key with Retry-After', async () => {
    const { call } = setup({}, { limiter: createMemoryRateLimiter({ limit: 1, windowMs: 60_000 }) })
    await call('list')
    const out = await call('list')
    expect(out.status).toBe(429)
    expect(out.headers?.['Retry-After']).toBeDefined()
  })
})
