/**
 * The public campaign API (Owlery's /api/v1/campaigns on eigenEnterprise's /api/mail convention),
 * framework-free so it can be tested end to end with fakes. Contract: docs/agents/send-mail.md.
 *
 *   GET    /api/mail/campaigns                    list (limit, before)
 *   POST   /api/mail/campaigns                    create (sendNow / scheduledAt start it at once)
 *   GET    /api/mail/campaigns/<id>               one campaign with its stats
 *   PATCH  /api/mail/campaigns/<id>               change a draft, scheduled or paused one
 *   DELETE /api/mail/campaigns/<id>               delete (pause a sending one first)
 *   POST   /api/mail/campaigns/<id>/schedule      send now or at scheduledAt
 *   POST   /api/mail/campaigns/<id>/pause
 *   POST   /api/mail/campaigns/<id>/resume
 *   GET    /api/mail/campaigns/<id>/recipients    per-recipient delivery records (status, limit, before)
 *
 * Also served at Owlery's own paths, /api/v1/campaigns, /<id> and /<id>/schedule|pause|resume (thin aliases
 * onto api-campaigns-route.ts: the same auth, bodies and answers as here).
 *
 * Order of checks: key (401) → "Can send mail" + "Can manage mail" on a key of the owner or an admin (403;
 * Owlery's FULL permission: a campaign mails whole contact books) → rate limit (429) → body (400) →
 * idempotency (replay / 409) → the campaign service (404 unknown campaign, 422 what the campaign
 * lacks). The owner's tick on the key is the consent, as for /api/mail/send: no approval round.
 * Audited per write with the key's name; never the mail's content.
 */
import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { CampaignService } from '../../../../modules/email/platform/campaigns/service'
import { CampaignError, CampaignNotFoundError } from '../../../../modules/email/platform/campaigns/service'
import {
  campaignCreateInput,
  campaignOut,
  campaignUpdateInput,
  draftPatch,
  recipientOut,
} from '../../../../modules/email/platform/campaigns/tools'
import { RECIPIENT_STATUSES } from '$lib/server/db/email-campaigns.schema'
import type { RateLimiter } from './api-send'
import { fromAllowed, type MailKeyScopes } from '../api-keys/mail-scopes'

export type CampaignApiService = Pick<
  CampaignService,
  'list' | 'get' | 'create' | 'update' | 'delete' | 'schedule' | 'pause' | 'resume' | 'recipients'
>

export type CampaignIdempotencyStore = {
  /** Reserve (keyId, idempotencyKey) for 24 h; the row already there when one younger than that exists. */
  claim(input: { keyId: string; idempotencyKey: string; requestHash: string }): Promise<
    | { kind: 'claimed'; id: string }
    | {
        kind: 'existing'
        id: string
        requestHash: string
        status: 'pending' | 'done'
        responseStatus: number | null
        response: Record<string, unknown> | null
      }
  >
  finish(id: string, responseStatus: number, response: Record<string, unknown>): Promise<void>
  /** Drop a reservation whose request failed, so a retry runs again. */
  release(id: string): Promise<void>
}

export type CampaignApiAudit = { keyName: string; action: CampaignApiAction; ok: boolean; campaignId: string | null; activity: string }

export type CampaignApiDeps = {
  campaigns: () => Promise<CampaignApiService>
  /** The (active) key's mail scopes (src/lib/server/api-keys/mail-scopes.ts); null for an unknown or revoked key. */
  scopes(keyId: string): Promise<MailKeyScopes | null>
  /** Whether the key's owner is the owner or an admin (campaigns are theirs to run, as on the pages). */
  isAdmin(userId: string): Promise<boolean>
  idempotency: CampaignIdempotencyStore
  limiter: RateLimiter
  audit(entry: CampaignApiAudit): Promise<void>
}

export type CampaignApiAction = 'list' | 'create' | 'get' | 'update' | 'delete' | 'schedule' | 'pause' | 'resume' | 'recipients'

export type CampaignApiRequest = {
  apiKey: { id: string; name: string } | null
  /** The key's owner: the person the campaign is made and changed by. */
  principalId: string
  action: CampaignApiAction
  id?: string
  body?: unknown
  query?: URLSearchParams
}

export type CampaignApiResult = { status: number; body: Record<string, unknown> | Record<string, unknown>[]; headers?: Record<string, string> }

const MAX_SCHEDULE_MS = 366 * 24 * 60 * 60 * 1000

const scheduledAt = z.iso
  .datetime({ offset: true })
  .refine((v) => new Date(v).getTime() - Date.now() <= MAX_SCHEDULE_MS, 'must be within the next year')

export const apiCreateBody = campaignCreateInput
  .extend({
    /** Start sending right away. */
    sendNow: z.boolean().optional(),
    /** Start sending at this time (ISO 8601). */
    scheduledAt: scheduledAt.optional(),
    idempotencyKey: z.string().min(1).max(128).optional(),
  })
  .strict()
  .superRefine((b, ctx) => {
    if (b.sendNow && b.scheduledAt) ctx.addIssue({ code: 'custom', path: ['scheduledAt'], message: 'leave it out with sendNow' })
  })

export const apiUpdateBody = campaignUpdateInput.omit({ id: true }).strict()

export const apiScheduleBody = z
  .object({
    /** ISO 8601 time to start sending; omitted = now. */
    scheduledAt: scheduledAt.optional(),
    /** Owlery's schedule call may set the batch size at the same time. */
    batchSize: campaignUpdateInput.shape.batchSize,
    idempotencyKey: z.string().min(1).max(128).optional(),
  })
  .strict()

const listQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  before: z.iso.datetime({ offset: true }).optional(),
})

const recipientsQuery = z.object({
  status: z.enum(RECIPIENT_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  before: z.iso.datetime({ offset: true }).optional(),
})

function fieldErrors(error: z.ZodError): Record<string, string> {
  const fields: Record<string, string> = {}
  for (const issue of error.issues) {
    if (issue.code === 'unrecognized_keys') {
      for (const k of issue.keys) fields[k] = 'unknown field'
      continue
    }
    const path = issue.path.length > 0 ? issue.path.join('.') : 'body'
    fields[path] ??= issue.message
  }
  return fields
}

/** Key order independent hash of the request (JSON values only). */
function requestHash(action: string, id: string | undefined, body: Record<string, unknown>): string {
  const canonical = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(canonical)
      : v && typeof v === 'object'
        ? Object.fromEntries(
            Object.entries(v as Record<string, unknown>)
              .filter(([k]) => k !== 'idempotencyKey')
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([k, x]) => [k, canonical(x)]),
          )
        : v
  return createHash('sha256').update(JSON.stringify([action, id ?? null, canonical(body)])).digest('hex')
}

const WRITES: readonly CampaignApiAction[] = ['create', 'update', 'delete', 'schedule', 'pause', 'resume']

const ACTIVITY: Record<CampaignApiAction, string> = {
  list: 'Listed the campaigns',
  create: 'Created a campaign',
  get: 'Read a campaign',
  update: 'Changed a campaign',
  delete: 'Deleted a campaign',
  schedule: 'Scheduled a campaign',
  pause: 'Paused a campaign',
  resume: 'Resumed a campaign',
  recipients: 'Read a campaign’s recipients',
}

export async function handleCampaignApi(deps: CampaignApiDeps, req: CampaignApiRequest): Promise<CampaignApiResult> {
  const key = req.apiKey
  if (!key) return { status: 401, body: { error: 'unauthorized' } }
  const write = WRITES.includes(req.action)
  const audit = async (ok: boolean, campaignId: string | null, why?: string) => {
    if (!write) return
    const activity = ok
      ? `${ACTIVITY[req.action]} (via key ${key.name})`
      : `Could not: ${ACTIVITY[req.action].toLowerCase()} (via key ${key.name}): ${why ?? 'refused'}`
    await deps.audit({ keyName: key.name, action: req.action, ok, campaignId, activity })
  }

  const scopes = await deps.scopes(key.id)
  if (!scopes?.mailSend || !scopes.mailManage || !(await deps.isAdmin(req.principalId))) {
    await audit(false, req.id ?? null, 'forbidden')
    return {
      status: 403,
      body: {
        error: 'forbidden',
        message: 'campaigns need a key of the owner or an admin with "Can send mail" and "Can manage mail" (Settings › API keys)',
      },
    }
  }
  // A key limited to one sender domain runs only campaigns sent from it (no default sender: it must name its From).
  const onlyDomain = scopes.mailDomain
  const offDomain = (c: { fromAddress: string | null }) => !fromAllowed(onlyDomain, c.fromAddress)
  const domainRefused = (): CampaignApiResult => ({
    status: 403,
    body: { error: 'domain_restricted', message: `this key may only run campaigns sent from an address on ${onlyDomain}: set "from" to one` },
  })

  const rate = deps.limiter.take(key.id)
  if (!rate.ok) {
    await audit(false, req.id ?? null, 'rate limited')
    return {
      status: 429,
      body: { error: 'rate_limited', message: `Too many requests from this key. Retry in ${rate.retryAfterSec}s.` },
      headers: { 'Retry-After': String(rate.retryAfterSec) },
    }
  }

  const campaigns = await deps.campaigns()
  const by = { principalId: req.principalId }

  const run = async (): Promise<CampaignApiResult> => {
    if (onlyDomain && req.id) {
      // Another domain's campaign does not exist for this key.
      if (offDomain(await campaigns.get(req.id))) throw new CampaignNotFoundError()
    }
    if (onlyDomain && (req.action === 'create' || req.action === 'update')) {
      const from = (req.body as { from?: unknown } | undefined)?.from
      if (from !== undefined && (typeof from !== 'string' || !fromAllowed(onlyDomain, from))) return domainRefused()
      if (req.action === 'create' && from === undefined) return domainRefused()
    }
    switch (req.action) {
      case 'list': {
        const q = listQuery.safeParse(Object.fromEntries(req.query ?? []))
        if (!q.success) return { status: 400, body: { error: 'invalid_request', fields: fieldErrors(q.error) } }
        const rows = await campaigns.list({ limit: q.data.limit, ...(q.data.before ? { before: new Date(q.data.before) } : {}) })
        return { status: 200, body: { data: rows.filter((c) => !offDomain(c)).map(campaignOut) } }
      }
      case 'get':
        return { status: 200, body: campaignOut(await campaigns.get(req.id!)) }
      case 'recipients': {
        const q = recipientsQuery.safeParse(Object.fromEntries(req.query ?? []))
        if (!q.success) return { status: 400, body: { error: 'invalid_request', fields: fieldErrors(q.error) } }
        const rows = await campaigns.recipients(req.id!, {
          limit: q.data.limit,
          ...(q.data.status ? { status: q.data.status } : {}),
          ...(q.data.before ? { before: new Date(q.data.before) } : {}),
        })
        return { status: 200, body: { data: rows.map(recipientOut) } }
      }
      case 'update': {
        const b = apiUpdateBody.safeParse(req.body)
        if (!b.success) return { status: 400, body: { error: 'invalid_request', fields: fieldErrors(b.error) } }
        return { status: 200, body: campaignOut(await campaigns.update(req.id!, draftPatch(b.data), by)) }
      }
      case 'delete':
        await campaigns.delete(req.id!, by)
        return { status: 200, body: { id: req.id!, removed: true } }
      case 'pause':
        return { status: 200, body: campaignOut(await campaigns.pause(req.id!, by)) }
      case 'resume':
        return { status: 200, body: campaignOut(await campaigns.resume(req.id!, by)) }
      case 'create': {
        const b = apiCreateBody.safeParse(req.body)
        if (!b.success) return { status: 400, body: { error: 'invalid_request', fields: fieldErrors(b.error) } }
        return idempotent(b.data.idempotencyKey, b.data, async () => {
          const created = await campaigns.create({ name: b.data.name, ...draftPatch(b.data) }, { ...by, via: 'api', apiKeyId: key.id })
          if (!b.data.sendNow && !b.data.scheduledAt) return { status: 200, body: campaignOut(created) }
          try {
            const started = await campaigns.schedule(created.id, b.data.scheduledAt ? new Date(b.data.scheduledAt) : null, by)
            return { status: 200, body: campaignOut(started) }
          } catch (err) {
            // The draft stays (Owlery keeps it too); the answer says why it did not start.
            if (err instanceof CampaignError) {
              return { status: 422, body: { error: 'invalid_campaign', message: err.message, campaign: campaignOut(await campaigns.get(created.id)) } }
            }
            throw err
          }
        })
      }
      case 'schedule': {
        const b = apiScheduleBody.safeParse(req.body ?? {})
        if (!b.success) return { status: 400, body: { error: 'invalid_request', fields: fieldErrors(b.error) } }
        return idempotent(b.data.idempotencyKey, b.data, async () => {
          if (b.data.batchSize !== undefined) await campaigns.update(req.id!, { batchSize: b.data.batchSize }, by)
          const out = await campaigns.schedule(req.id!, b.data.scheduledAt ? new Date(b.data.scheduledAt) : null, by)
          return { status: 200, body: campaignOut(out) }
        })
      }
    }
  }

  /** Owlery's idempotency service: one key, one outcome for 24 h; a different request under it is 409. */
  const idempotent = async (idempotencyKey: string | undefined, body: Record<string, unknown>, act: () => Promise<CampaignApiResult>): Promise<CampaignApiResult> => {
    if (!idempotencyKey) return act()
    const hash = requestHash(req.action, req.id, body)
    const claim = await deps.idempotency.claim({ keyId: key.id, idempotencyKey, requestHash: hash })
    if (claim.kind === 'existing') {
      if (claim.requestHash !== hash) {
        return { status: 409, body: { error: 'idempotency_conflict', message: 'This idempotencyKey was already used with a different request.' } }
      }
      if (claim.status === 'pending' || claim.responseStatus === null || claim.response === null) {
        return { status: 409, body: { error: 'idempotency_conflict', message: 'A request with this idempotencyKey is still in progress. Retry in a few seconds.' } }
      }
      return { status: claim.responseStatus, body: { ...claim.response, replayed: true } }
    }
    try {
      const out = await act()
      if (out.status < 500 && !Array.isArray(out.body)) await deps.idempotency.finish(claim.id, out.status, out.body)
      else await deps.idempotency.release(claim.id)
      return out
    } catch (err) {
      await deps.idempotency.release(claim.id)
      throw err
    }
  }

  try {
    const out = await run()
    const campaignId = req.id ?? (!Array.isArray(out.body) && typeof out.body.id === 'string' ? out.body.id : null)
    await audit(out.status < 400, campaignId, out.status < 400 ? undefined : String((out.body as Record<string, unknown>).error ?? out.status))
    return out
  } catch (err) {
    if (err instanceof CampaignNotFoundError) {
      await audit(false, req.id ?? null, 'not found')
      return { status: 404, body: { error: 'campaign_not_found', message: err.message } }
    }
    if (err instanceof CampaignError) {
      await audit(false, req.id ?? null, err.message)
      return { status: 422, body: { error: 'invalid_campaign', message: err.message } }
    }
    throw err
  }
}
