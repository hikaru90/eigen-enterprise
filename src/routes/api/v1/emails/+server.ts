import type { RequestEvent, RequestHandler } from './$types'
import { dbIdempotencyStore, idempotent } from '$lib/server/mail/api-v1/idempotency'
import { parseInput, readBody, v1Audit, v1Json, v1Route } from '$lib/server/mail/api-v1/http'
import { serializeEmail, v1SendOne, v1SendSchema } from '$lib/server/mail/api-v1/emails'
import { liveV1SendDeps } from '$lib/server/mail/api-v1/live'
import { emailPlatform } from '../../../../lib/core-modules/email/platform/service'

/**
 * Owlery's /api/v1/emails: GET the sent-mail log, newest first (?limit, ?cursor),
 * POST one mail (Idempotency-Key header: the first answer is replayed for 24h).
 */
export const GET: RequestHandler = v1Route({ manage: false }, async ({ url }: RequestEvent, key) => {
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit') ?? 30) || 30, 1), 100)
  const cursor = url.searchParams.get('cursor')
  const before = cursor ? new Date(cursor) : undefined
  const rows = await emailPlatform().store.listMessages({
    limit: limit + 1,
    ...(before && !Number.isNaN(before.getTime()) ? { before } : {}),
    // A key limited to one sender domain reads only the mail sent from it.
    ...(key.mailDomain ? { fromDomain: key.mailDomain } : {}),
  })
  const more = rows.length > limit
  const items = more ? rows.slice(0, limit) : rows
  return v1Json(200, { data: items.map((m) => serializeEmail(m)), nextCursor: more ? items[items.length - 1]!.createdAt.toISOString() : null })
})

export const POST: RequestHandler = v1Route({ manage: false }, async ({ request }: RequestEvent, key) => {
  const body = await readBody(request)
  const out = await idempotent(
    dbIdempotencyStore(),
    { keyId: key.id, idempotencyKey: request.headers.get('Idempotency-Key'), route: 'POST /api/v1/emails', body },
    async () => {
      const input = parseInput(v1SendSchema, body)
      const sent = await v1SendOne(liveV1SendDeps(), key, input)
      await v1Audit(key, { tool: 'email.api_v1_send', activity: `Sent an email to ${[input.to].flat().join(', ')}` })
      return { status: 200, body: sent }
    },
  )
  return v1Json(out.status, out.body, out.replayed ? { 'Idempotent-Replayed': 'true' } : undefined)
})
