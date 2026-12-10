import { z } from 'zod'
import type { MailAnalyticsService } from '../../../../modules/email/platform/analytics/service'
import { MAIL_KIND_FILTERS } from '../../../../modules/email/platform/analytics/series'

/**
 * GET /api/mail/analytics/email-time-series and …/reputation-metrics (Owlery's /api/v1/analytics/*): the
 * mail analytics for an app's own dashboard, on the same API keys as POST /api/mail/send — a key the owner
 * allowed to send mail (counts only, never an address of a recipient).
 */

export type MailAnalyticsApiDeps = {
  canSendMail(keyId: string): Promise<boolean>
  /** A key limited to one sender domain reads only that domain's numbers (Owlery's apiKey.domainId). */
  mailDomain(keyId: string): Promise<string | null>
  analytics(): MailAnalyticsService
}

export type ApiResult = { status: number; body: unknown }

const query = z
  .object({
    days: z.enum(['7', '30', '90']).default('30'),
    kind: z.enum(MAIL_KIND_FILTERS).default('all'),
    sender: z.email().optional(),
    domain: z.string().min(1).max(253).optional(),
  })
  .strict()

function parseQuery(params: URLSearchParams) {
  const raw = Object.fromEntries(params.entries())
  return query.safeParse(raw)
}

function invalid(error: z.ZodError): ApiResult {
  return {
    status: 400,
    body: { error: 'invalid_request', fields: Object.fromEntries(error.issues.map((i) => [i.path.join('.') || 'query', i.message])) },
  }
}

export async function handleAnalytics(
  deps: MailAnalyticsApiDeps,
  req: { apiKey: { id: string }; which: 'email-time-series' | 'reputation-metrics'; params: URLSearchParams },
): Promise<ApiResult> {
  if (!(await deps.canSendMail(req.apiKey.id))) {
    return { status: 403, body: { error: 'forbidden', message: 'this key may not use the mail API' } }
  }
  const parsed = parseQuery(req.params)
  if (!parsed.success) return invalid(parsed.error)
  const p = parsed.data
  const onlyDomain = (await deps.mailDomain(req.apiKey.id))?.toLowerCase() ?? null
  if (onlyDomain) {
    const senderDomain = p.sender ? p.sender.slice(p.sender.lastIndexOf('@') + 1).toLowerCase() : null
    if ((p.domain && p.domain.toLowerCase() !== onlyDomain) || (senderDomain && senderDomain !== onlyDomain)) {
      return { status: 403, body: { error: 'domain_restricted', message: `this key may only read ${onlyDomain}` } }
    }
  }
  const domain = onlyDomain ?? p.domain
  const filter = { kind: p.kind, ...(p.sender ? { sender: p.sender } : {}), ...(domain ? { domain } : {}) }
  if (req.which === 'email-time-series') {
    return { status: 200, body: await deps.analytics().timeSeries({ ...filter, days: Number(p.days) }) }
  }
  return { status: 200, body: await deps.analytics().reputation(filter) }
}
