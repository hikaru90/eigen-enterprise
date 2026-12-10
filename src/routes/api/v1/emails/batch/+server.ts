import type { RequestEvent, RequestHandler } from './$types'
import { dbIdempotencyStore, idempotent } from '$lib/server/mail/api-v1/idempotency'
import { fieldErrors, parseInput, readBody, v1Audit, v1ErrorOf, v1Json, v1Route } from '$lib/server/mail/api-v1/http'
import { v1BatchSchema, v1SendOne, v1SendSchema } from '$lib/server/mail/api-v1/emails'
import { liveV1SendDeps } from '$lib/server/mail/api-v1/live'

/**
 * Owlery's /api/v1/emails/batch: up to 100 mails, each sent on its own; the
 * answer lists { id, status } or { error } per mail, in order.
 */
export const POST: RequestHandler = v1Route({ manage: false }, async ({ request }: RequestEvent, key) => {
  const body = await readBody(request)
  const out = await idempotent(
    dbIdempotencyStore(),
    { keyId: key.id, idempotencyKey: request.headers.get('Idempotency-Key'), route: 'POST /api/v1/emails/batch', body },
    async () => {
      const { emails } = parseInput(v1BatchSchema, body)
      const deps = liveV1SendDeps()
      const data: Array<{ id: string; status: string } | { error: string; code: string; details?: unknown }> = []
      for (const raw of emails) {
        const parsed = v1SendSchema.safeParse(raw)
        if (!parsed.success) {
          data.push({ error: 'Validation failed', code: 'VALIDATION_ERROR', details: { fields: fieldErrors(parsed.error) } })
          continue
        }
        try {
          data.push(await v1SendOne(deps, key, parsed.data))
        } catch (err) {
          const e = v1ErrorOf(err)
          if (!e) throw err
          data.push({ error: e.message, code: e.code, ...(e.details !== undefined ? { details: e.details } : {}) })
        }
      }
      const sent = data.filter((d) => 'id' in d).length
      await v1Audit(key, { tool: 'email.api_v1_batch', activity: `Sent ${sent} of ${emails.length} emails in a batch`, ok: sent === emails.length })
      return { status: 200, body: { data } }
    },
  )
  return v1Json(out.status, out.body, out.replayed ? { 'Idempotent-Replayed': 'true' } : undefined)
})
