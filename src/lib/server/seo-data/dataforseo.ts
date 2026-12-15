import { z } from 'zod'
import { creditStatementSchema, type CreditStatement } from '$lib/ai-usage/credit'
import type { DomainsConfig } from '$lib/server/domains/config'
import {
  HOSTED_DATAFORSEO_REFUSALS,
  HostedDataForSeoRefusal,
  type HostedDataForSeo,
  type HostedDataForSeoAnswer,
  type HostedDataForSeoAvailability,
  type HostedDataForSeoCode,
  type HostedDataForSeoRequest,
} from '../../../../contracts/sdk/official/hosting'

/**
 * eigenEnterprise's DataForSEO account, paid from the credit (plan/phase-seo-modules.md §3.3, decision S8):
 * the box half of the pass-through. The Cloud holds the one DataForSEO login and charges each request to the
 * company's prepaid credit; this server asks it with its own token (EE_DOMAINS_*, the one /api/ai-credit/v1
 * uses), so a module (`ctx.hosting.dataforseo`) never sees the token. Each paid answer carries the fresh credit
 * statement, kept like the AI credit keeps its own, so Settings → AI is current after every call.
 *
 * Wire: GET /api/seo-data/v1/dataforseo → `{ available: true, markup, usdToEur }`;
 * POST /api/seo-data/v1/dataforseo `{ method, path, body? }` → `{ status, envelope, costUsd, chargedEur, credit }`;
 * refusals `{ error }` with 401 / 400 / 403 / 402 / 503 / 502.
 */

export type HostedDataForSeoDeps = {
  /** The hosting's API and this server's token (EE_DOMAINS_*); null = not hosted. */
  config(): DomainsConfig | null
  fetch: typeof fetch
  /** Keeps the statement a paid answer brought (aiCredit.keep). */
  keepCredit(statement: CreditStatement): Promise<unknown>
}

const PATH = '/api/seo-data/v1/dataforseo'
const AVAILABLE_TIMEOUT_MS = 10_000
/** Live DataForSEO calls (LLM responses, Labs) can take well over a minute; the Cloud waits for them. */
export const SEND_TIMEOUT_MS = 130_000

/** The sentence people see for each refusal (plain English; a module may word its own by code). */
export const HOSTED_DATAFORSEO_REASONS: Record<HostedDataForSeoCode, string> = {
  not_hosted: 'This server is not on eigenEnterprise’s hosting, so it can only use the company’s own DataForSEO login.',
  unauthorized: 'eigenEnterprise Cloud did not accept this server’s token, so SEO data from eigenEnterprise is not available.',
  bad_request: 'eigenEnterprise Cloud could not read the SEO data request.',
  path_not_allowed: 'eigenEnterprise’s DataForSEO account does not answer this kind of request.',
  not_included: 'SEO data from eigenEnterprise is not part of the Free plan. It comes with Professional, from the 3rd person (Settings → Members).',
  out_of_credit: 'The credit is used up. Buy more in Settings → AI to fetch SEO data again.',
  payment_due: 'An invoice is still unpaid. Once it is paid, SEO data from eigenEnterprise works again.',
  not_configured: 'eigenEnterprise has not set up its DataForSEO account yet.',
  no_rate: 'Today’s exchange rate is not known yet, so SEO data cannot be priced. Try again later.',
  upstream: 'DataForSEO did not answer. Nothing was charged for it.',
}

const availableAnswer = z.object({ available: z.literal(true), markup: z.number().positive(), usdToEur: z.number().positive() })
const sendAnswer = z.object({
  status: z.number().int(),
  envelope: z.unknown().refine((v) => v !== undefined, 'envelope is missing'),
  costUsd: z.number().nonnegative(),
  chargedEur: z.number().nonnegative(),
  credit: creditStatementSchema,
})
const refusalBody = z.object({ error: z.enum(HOSTED_DATAFORSEO_REFUSALS) })

const refusal = (code: HostedDataForSeoCode) => new HostedDataForSeoRefusal(code, HOSTED_DATAFORSEO_REASONS[code])

export function createHostedDataForSeo(deps: HostedDataForSeoDeps): HostedDataForSeo {
  async function call(init: RequestInit, timeoutMs: number): Promise<{ res: Response; body: unknown } | null> {
    const config = deps.config()
    if (!config) return null
    let res: Response
    try {
      res = await deps.fetch(`${config.apiBase}${PATH}`, {
        ...init,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${config.token}` },
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (err) {
      throw new Error(`eigenEnterprise Cloud could not be reached for SEO data: ${err instanceof Error ? err.message : String(err)}`, { cause: err })
    }
    return { res, body: await res.json().catch(() => null) }
  }

  /** The Cloud's refusal code, or a loud error for an answer outside the wire. */
  function refusalCode(res: Response, body: unknown): HostedDataForSeoCode {
    if (res.status === 401) return 'unauthorized'
    const why = refusalBody.safeParse(body)
    if (res.status >= 400 && why.success) return why.data.error
    const said = body && typeof body === 'object' && 'error' in body ? `, ${String((body as { error: unknown }).error)}` : ''
    throw new Error(`eigenEnterprise Cloud answered the SEO data request out of contract (${res.status}${said}).`)
  }

  return {
    async available(): Promise<HostedDataForSeoAvailability> {
      const answer = await call({ method: 'GET' }, AVAILABLE_TIMEOUT_MS)
      if (!answer) return { ok: false, code: 'not_hosted', reason: HOSTED_DATAFORSEO_REASONS.not_hosted }
      if (answer.res.status === 200) {
        const ok = availableAnswer.safeParse(answer.body)
        if (!ok.success) throw new Error('eigenEnterprise Cloud said SEO data is available without its price (markup, usdToEur).')
        return { ok: true, markup: ok.data.markup, usdToEur: ok.data.usdToEur }
      }
      const code = refusalCode(answer.res, answer.body)
      return { ok: false, code, reason: HOSTED_DATAFORSEO_REASONS[code] }
    },

    async send(req: HostedDataForSeoRequest): Promise<HostedDataForSeoAnswer> {
      if (req.method !== 'GET' && req.method !== 'POST') throw new Error(`A DataForSEO request is GET or POST, not ${String(req.method)}.`)
      if (typeof req.path !== 'string' || req.path.trim() === '') throw new Error('A DataForSEO request needs its path.')
      const wire = req.body === undefined ? { method: req.method, path: req.path } : { method: req.method, path: req.path, body: req.body }
      const answer = await call({ method: 'POST', body: JSON.stringify(wire) }, SEND_TIMEOUT_MS)
      if (!answer) throw refusal('not_hosted')
      if (answer.res.status !== 200) throw refusal(refusalCode(answer.res, answer.body))
      const ok = sendAnswer.safeParse(answer.body)
      if (!ok.success) throw new Error('eigenEnterprise Cloud answered the SEO data request without DataForSEO’s answer, its cost or the credit.')
      const { credit, ...data } = ok.data
      try {
        await deps.keepCredit(credit)
      } catch (err) {
        // The request is paid for and its answer is good: handing it back keeps it from being sent (and paid) again.
        // The credit view stays at the last statement until the next call or refresh brings a newer one.
        console.error(`[seo-data] the credit statement of a DataForSEO call could not be kept: ${err instanceof Error ? err.message : String(err)}`)
      }
      return { status: data.status, envelope: data.envelope, costUsd: data.costUsd, chargedEur: data.chargedEur }
    },
  }
}
