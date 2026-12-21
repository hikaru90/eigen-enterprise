import type { AiAmounts, AiUsageOverview, AiUsageProductId } from './overview'
import { usageProductLabel, USAGE_PRODUCT_IDS } from './overview'
import { AI_USAGE_PERIODS, shownAmount, type AiUsagePeriod } from './period'

export { AI_USAGE_PERIODS, formatShown, periodLabel, shownAmount, type AiUsagePeriod } from './period'

/** Pure view state of Settings → AI usage: the period switch and the daily bars. */

/** The period the page's address names (30 days when it names none); null: not a period. */
export function periodOf(raw: string | null): AiUsagePeriod | null {
  if (raw === null) return '30'
  return AI_USAGE_PERIODS.find((p) => p.id === raw)?.id ?? null
}

const dayOf = (date: Date) => date.toISOString().slice(0, 10)

function shiftDay(day: string, by: number): string {
  const date = new Date(`${day}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + by)
  return dayOf(date)
}

/** The tool input of a period: whole UTC days, today included. */
export function periodRange(period: AiUsagePeriod, now: Date): { from?: string; to?: string } {
  const days = AI_USAGE_PERIODS.find((p) => p.id === period)!.days
  if (days === null) return {}
  const to = dayOf(now)
  return { from: shiftDay(to, 1 - days), to }
}

/** Billing set: the provider-reported USD the € is invoiced from (shown beside it). */
export function providerUsdOf(amounts: AiAmounts): number {
  if (amounts.providerUsd === undefined) throw new Error('The AI usage overview names a billing but an amount has no provider USD.')
  return amounts.providerUsd
}

/** One day of the chart, in the page's amount (shownAmount). */
export type DailyBar = {
  date: string
  amount: number
  segments: { id: AiUsageProductId; label: string; amount: number }[]
}

/** One bar per day of the period (days without cost at zero), its products in catalog order. */
export function dailyBars(overview: AiUsageOverview): DailyBar[] {
  const first = overview.from ?? overview.daily[0]?.date
  const last = overview.to ?? overview.daily.at(-1)?.date
  if (first === undefined || last === undefined) return []
  const billed = overview.billing !== null
  const byDate = new Map(
    overview.daily.map((d) => {
      if (billed && (d.invoicedEur === undefined || d.productsEur === undefined)) {
        throw new Error(`The AI usage overview names a billing but ${d.date} has no invoiced EUR.`)
      }
      return [d.date, billed ? { amount: d.invoicedEur!, products: d.productsEur! } : { amount: d.costUsd, products: d.products }]
    }),
  )
  const bars: DailyBar[] = []
  for (let date = first; date <= last; date = shiftDay(date, 1)) {
    const day = byDate.get(date)
    bars.push({
      date,
      amount: day?.amount ?? 0,
      segments: USAGE_PRODUCT_IDS.filter((id) => (day?.products[id] ?? 0) > 0).map((id) => ({
        id,
        label: usageProductLabel(id),
        amount: day!.products[id]!,
      })),
    })
  }
  return bars
}

/** The products with an amount in the period, in catalog order (the chart's legend). */
export function usedProducts(overview: AiUsageOverview): AiUsageOverview['products'] {
  return overview.products.filter((p) => shownAmount(p, overview.billing) > 0)
}

// Muted design tokens (softened toward grey), stable per product by its place in the catalog
// order; past six hues the cycle repeats lighter. The unattributed bucket stays plain grey.
const HUES = ['--tone-blue', '--tone-green', '--tone-coral', '--tone-yellow', '--tone-taupe', '--tone-ice']

/** A product's colour in the usage chart, its legend and the usage pill's bars (one colour per product everywhere). */
export function productTone(id: AiUsageProductId): string {
  const i = USAGE_PRODUCT_IDS.indexOf(id)
  if (i === USAGE_PRODUCT_IDS.length - 1) return 'var(--tone-grey)'
  const strength = i < HUES.length ? 75 : 45
  return `color-mix(in oklab, var(${HUES[i % HUES.length]}) ${strength}%, var(--tone-grey))`
}

/** One horizontal bar of the usage pill: a product, its amount and its share of the largest. */
export type ProductBar = { id: AiUsageProductId; label: string; amount: number; share: number; calls: number }

/** The products that used the most in the overview, largest first, at most `limit`; share 1 = the largest. */
export function topProductBars(overview: AiUsageOverview, limit: number): ProductBar[] {
  const used = usedProducts(overview)
    .map((p) => ({ id: p.id, label: usageProductLabel(p.id), amount: shownAmount(p, overview.billing), calls: p.calls }))
    .sort((a, b) => b.amount - a.amount || b.calls - a.calls)
    .slice(0, limit)
  const top = used[0]?.amount ?? 0
  return used.map((p) => ({ ...p, share: top > 0 ? p.amount / top : 0 }))
}
