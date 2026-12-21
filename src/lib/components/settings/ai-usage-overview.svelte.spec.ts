import { describe, expect, it } from 'vitest'
import { render } from 'vitest-browser-svelte'
import { page } from 'vitest/browser'
import { foldAiUsage, type AiUsageRow } from '$lib/ai-usage/overview'
import { AI_PRODUCT_IDS } from '$lib/ai-usage/tasks'
import AiUsageOverview from './ai-usage-overview.svelte'

/**
 * Settings → AI usage: a view of settings.ai_usage_overview — totals, the daily bars and the
 * three tables with their breakdowns. Amounts and counts only.
 */

const row = (over: Partial<AiUsageRow>): AiUsageRow => ({
  userId: 'u-mia',
  name: 'Mia',
  kind: 'person',
  task: 'brain.retrieval_rerank',
  model: 'm/one',
  day: '2026-11-26',
  costUsd: 1.5,
  calls: 3,
  promptTokens: 1000,
  completionTokens: 200,
  cachedTokens: 400,
  eigenInferenceUsd: 0,
  ...over,
})

const overview = foldAiUsage(
  [row({}), row({ userId: 'u-cw', name: 'Marketing', kind: 'coworker', task: 'coworkers.turn', model: null, costUsd: 0.5, calls: 2 })],
  { from: '2026-11-25', to: '2026-11-27' },
)

const rowOf = (testid: string) => page.getByTestId(testid)

describe('ai-usage-overview.svelte', () => {
  it("a member's own usage (f869112e): titled as theirs, the same folds, no per-person table", async () => {
    render(AiUsageOverview, { overview, period: '7', scope: 'mine', calls: [] })
    await expect.element(page.getByRole('heading', { name: 'Your AI usage' })).toBeVisible()
    await expect.element(page.getByTestId('ai-usage-spend')).toHaveTextContent('$2.00')
    expect(page.getByTestId('ai-usage-people').elements()).toHaveLength(0)
  })
  it('shows the totals, a bar for every day and the period switch', async () => {
    render(AiUsageOverview, { overview, period: '7', scope: 'company', calls: [] })
    await expect.element(page.getByTestId('ai-usage-spend')).toHaveTextContent('$2.00')
    await expect.element(page.getByTestId('ai-usage-calls')).toHaveTextContent('5')
    await expect.element(page.getByTestId('ai-usage-tokens')).toHaveTextContent('2.4k tokens')
    expect(page.getByTestId('ai-usage-day').elements()).toHaveLength(3)
    await expect.element(page.getByRole('link', { name: 'Last 7 days' })).toHaveAttribute('aria-current', 'page')
    await expect.element(page.getByRole('link', { name: 'Last 90 days' })).toHaveAttribute('href', '/settings/ai-usage?period=90')
  })

  it('the period pills say what they span (Contribute f3d03bd0) and, on the hosted plan, that it is invoiced (Contribute cfc2df03)', async () => {
    render(AiUsageOverview, { overview, period: '30', scope: 'company', calls: [] })
    const nav = page.getByRole('navigation', { name: 'Period' })
    await expect.element(nav.getByRole('link', { name: 'Last 30 days', exact: true })).toHaveAttribute('aria-current', 'page')
    await expect.element(nav.getByRole('link', { name: 'All time' })).toBeVisible()
    const billing = { currency: 'EUR' as const, markup: 1.2, usdToEur: 0.95, rateDay: '2026-11-27' }
    const hosted = foldAiUsage([], { from: '2026-11-25', to: '2026-11-27' }, billing)
    render(AiUsageOverview, { overview: hosted, period: '7', scope: 'company', calls: [] })
    const hostedNav = page.getByRole('navigation', { name: 'Period' })
    await expect.element(hostedNav.getByRole('link', { name: 'Last 7 days (invoiced)' })).toHaveAttribute('aria-current', 'page')
    await expect.element(hostedNav.getByRole('link', { name: 'All time (invoiced)' })).toBeVisible()
  })

  it('the active period pill is the lit pill on the track, the inactive ones muted (Contribute 5e9d1936)', async () => {
    render(AiUsageOverview, { overview, period: '7', scope: 'company', calls: [] })
    const nav = page.getByRole('navigation', { name: 'Period' })
    // Owner 2026-12-21: one tab style everywhere — the kit's PillTabs; the current one carries the sliding pill.
    const active = nav.getByRole('link', { name: 'Last 7 days' })
    await expect.element(active).toHaveAttribute('data-pill-on', '')
    await expect.element(active).toHaveAttribute('aria-current', 'page')
    await expect.element(active).not.toHaveClass('text-muted-foreground')
    const inactive = nav.getByRole('link', { name: 'Last 30 days' })
    await expect.element(inactive).not.toHaveAttribute('data-pill-on')
    await expect.element(inactive).not.toHaveAttribute('aria-current')
    await expect.element(inactive).toHaveClass('text-muted-foreground')
  })

  it('lists every product, also at zero, and opens a product into its tasks', async () => {
    render(AiUsageOverview, { overview, period: '7', scope: 'company', calls: [] })
    expect(page.getByTestId('ai-usage-product-row').elements()).toHaveLength(AI_PRODUCT_IDS.length + 1)
    expect(page.getByText('Ranking search results').elements()).toHaveLength(0)
    // exact: the "Your company brain" row would otherwise also match (Contribute 6e858f16 rename).
    await rowOf('ai-usage-products').getByRole('button', { name: 'Brain', exact: true }).click()
    await expect.element(page.getByText('Ranking search results')).toBeVisible()
  })

  it('shows each person and co-worker with their products behind their row', async () => {
    render(AiUsageOverview, { overview, period: '7', scope: 'company', calls: [] })
    const people = rowOf('ai-usage-people')
    await expect.element(people.getByText('AI co-worker', { exact: true })).toBeVisible()
    await people.getByRole('button', { name: 'Mia' }).click()
    await expect.element(people.getByTestId('ai-usage-sub-row')).toHaveTextContent('Brain')
  })

  it('names the models, a call without a recorded one as such', async () => {
    render(AiUsageOverview, { overview, period: '7', scope: 'company', calls: [] })
    await expect.element(rowOf('ai-usage-models').getByText('m/one')).toBeVisible()
    await expect.element(rowOf('ai-usage-models').getByText('Not recorded')).toBeVisible()
  })

  it('self-hosted: USD as logged, no billing line', async () => {
    render(AiUsageOverview, { overview, period: '7', scope: 'company', calls: [] })
    await expect.element(page.getByTestId('ai-usage-spend')).toHaveTextContent('$2.00')
    expect(page.getByTestId('ai-usage-billing').elements()).toHaveLength(0)
    expect(page.getByTestId('ai-usage-provider-usd').elements()).toHaveLength(0)
  })

  it('hosted with eigenInference: € invoiced everywhere, the provider USD beside it, the rate and its day stated', async () => {
    const billing = { currency: 'EUR' as const, markup: 1.2, usdToEur: 0.95, rateDay: '2026-11-27' }
    const hosted = foldAiUsage(
      [row({ costUsd: 1.2, eigenInferenceUsd: 1 }), row({ userId: 'u-cw', name: 'Marketing', kind: 'coworker', task: 'coworkers.turn', model: null, costUsd: 0.6, eigenInferenceUsd: 0.5, calls: 2 })],
      { from: '2026-11-25', to: '2026-11-27' },
      billing,
    )
    render(AiUsageOverview, { overview: hosted, period: '7', scope: 'company', calls: [] })
    await expect.element(page.getByTestId('ai-usage-spend')).toHaveTextContent('€1.71')
    await expect.element(page.getByTestId('ai-usage-provider-usd')).toHaveTextContent('$1.50 provider cost')
    await expect.element(page.getByTestId('ai-usage-billing')).toHaveTextContent('provider cost × 1.2, at 1 USD = 0.95 EUR (rate of 2026-11-27)')
    // exact: "Your company brain" also contains "Brain" (Contribute 6e858f16 rename).
    const brain = rowOf('ai-usage-products').getByRole('row', { name: 'Brain €1.14 $1.00' })
    await expect.element(brain).toHaveTextContent('€1.14')
    await expect.element(brain).toHaveTextContent('$1.00')
    await expect.element(rowOf('ai-usage-products').getByText('Invoiced', { exact: true })).toBeVisible()
    await expect.element(page.getByRole('button', { name: /Nov 26: €1\.71/ })).toBeVisible()
  })

  it('says so when the period has no calls', async () => {
    render(AiUsageOverview, { overview: foldAiUsage([], { from: '2026-11-21', to: '2026-11-27' }), period: '7', scope: 'company', calls: [] })
    await expect.element(page.getByTestId('ai-usage-empty')).toBeVisible()
  })

  it('hovering a day floats its readout over the bars: the card keeps its height (no layout shift, owner 12-21)', async () => {
    // Component specs run without Tailwind (vitest.browser.config.ts): the float is the readout's
    // `absolute` class over the chart's `relative` box, not a computed style or a measured height.
    render(AiUsageOverview, { overview, period: '7', scope: 'company', calls: [] })
    const chart = page.getByTestId('ai-usage-day').first()
    await chart.hover()
    const detail = page.getByTestId('ai-usage-day-detail')
    await expect.element(detail).toBeVisible()
    expect(detail.element().classList.contains('absolute')).toBe(true)
    expect(detail.element().parentElement?.closest('.relative')).not.toBeNull()
  })

  it('the call log lists the period’s calls one attempt at a time; a failed one shows its error', async () => {
    const calls = [
      { at: '2026-11-27T10:00:00.000Z', userId: 'u-mia', name: 'Mia', task: 'assistant.turn', model: 'm/one', operation: 'chat', attempt: 2, outcome: 'error' as const, durationMs: 1500, costUsd: 0.002, error: 'provider timed out', traceId: null, promptTokens: 100, completionTokens: 20, cachedTokens: null },
      { at: '2026-11-27T09:00:00.000Z', userId: 'u-mia', name: 'Mia', task: 'assistant.turn', model: 'm/one', operation: 'chat', attempt: 1, outcome: 'ok' as const, durationMs: 800, costUsd: 0.01, error: null, traceId: null, promptTokens: 1000, completionTokens: 200, cachedTokens: 0 },
    ]
    render(AiUsageOverview, { overview, period: '7', scope: 'company', calls })
    expect(page.getByTestId('ai-usage-log-row').elements()).toHaveLength(2)
    await expect.element(page.getByTestId('ai-usage-log-error')).toHaveTextContent('provider timed out')
    await expect.element(page.getByTestId('ai-usage-log-row').first()).toHaveTextContent(/Failed · attempt 2/)
    render(AiUsageOverview, { overview, period: '7', scope: 'mine', calls: [] })
    await expect.element(page.getByTestId('ai-usage-log-empty')).toBeVisible()
  })
})
