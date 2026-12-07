import { z } from 'zod'
import { KernelError } from '$lib/kernel/errors'
import { planSchema, type Plan } from '$lib/plan/plan'
import type { DomainsConfig } from '$lib/server/domains/config'

/**
 * The owner accepts the price of the next person (Free → Professional): os tells the control plane,
 * with the per-box token it already has (EE_DOMAINS_*), and gets the new plan back at once. The
 * control plane refuses a price the owner did not see.
 */

const answer = z.object({ plan: planSchema.nullable() })
const refusal = z.object({ error: z.string(), seatCents: z.number().optional() })

export async function requestUpgrade(
  input: { seatCents: number; confirmedBy: string },
  deps: { config: DomainsConfig | null; fetch: typeof fetch },
): Promise<Plan | null> {
  if (!deps.config) throw new KernelError('not_configured', 'This server is not connected to the hosting, so its plan can’t be changed here.')
  const res = await deps.fetch(`${deps.config.apiBase}/api/plan/v1/upgrade`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${deps.config.token}` },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(15_000),
  })
  const body: unknown = await res.json().catch(() => null)
  if (res.ok) {
    const parsed = answer.safeParse(body)
    if (!parsed.success) throw new Error('the hosting answered the upgrade without a plan')
    return parsed.data.plan
  }
  const why = refusal.safeParse(body)
  if (why.success && why.data.error === 'price_changed') throw new KernelError('invalid_input', 'The price has changed. Reload the page to see the current one.')
  if (why.success && why.data.error === 'payment_due') throw new KernelError('plan_limit', 'An invoice is still unpaid. Once it is paid, you can add more people.')
  throw new Error(`the hosting refused the upgrade (${res.status})`)
}

/** A short-lived link to Stripe's customer portal: card, billing address, VAT number, invoices. For the owner only. */
export async function requestPortal(deps: { config: DomainsConfig | null; fetch: typeof fetch }): Promise<string> {
  if (!deps.config) throw new KernelError('not_configured', 'This server is not connected to the hosting, so there is nothing to pay here.')
  const res = await deps.fetch(`${deps.config.apiBase}/api/plan/v1/portal`, {
    method: 'POST',
    headers: { authorization: `Bearer ${deps.config.token}` },
    signal: AbortSignal.timeout(15_000),
  })
  const parsed = z.object({ url: z.url({ protocol: /^https$/ }) }).safeParse(await res.json().catch(() => null))
  if (!res.ok || !parsed.success) throw new Error(`the hosting gave no billing link (${res.status})`)
  return parsed.data.url
}
