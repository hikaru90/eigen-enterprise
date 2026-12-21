<script lang="ts">
  import { resolve } from '$app/paths'
  import { billingLine } from '$lib/ai-usage/billing'
  import { usageProductLabel, usageTaskLabel, type AiAmounts, type AiUsageOverview, type AiUsageProductId } from '$lib/ai-usage/overview'
  import { formatAiUsd, formatTokens } from '$lib/ai-usage/usage'
  import { AI_USAGE_PERIODS, dailyBars, formatShown, periodLabel, productTone, providerUsdOf, shownAmount, usedProducts, type AiUsagePeriod } from '$lib/ai-usage/view'
  import type { AiCall } from '$lib/kernel/ai-usage-tools'
  import { Button } from '$lib/components/ui/button'
  import SettingsHeader from '$lib/components/settings/settings-header.svelte'
  import { m } from '$lib/paraglide/messages.js'
  import { getLocale } from '$lib/paraglide/runtime'

  /**
   * Settings → AI usage (plan/phase-ai-usage-overview.md §5), a view of
   * settings.ai_usage_overview: where the company's AI money goes. Observation only: amounts
   * and counts, people listed by name. Each product has its own muted colour
   * (bars and legend alike, round 12-10); picking one in the legend fades the others. On the hosted plan with eigenInference (overview.billing) every amount is the
   * € the company is invoiced, the provider's USD beside it, and the rate is stated.
   *
   * scope 'mine' (f869112e): a member's own usage (settings.my_ai_usage breakdown) — the same
   * folds, titled as theirs, without the per-person table (it would hold only them).
   *
   * calls (owner 12-21): the period's latest model calls one attempt at a time — the log behind
   * the folds (settings.ai_calls, or settings.my_ai_calls for a member's own), newest first.
   * The chart's day readout floats over the bars, so hovering never moves the page.
   */
  let {
    overview,
    calls,
    period,
    scope,
  }: { overview: AiUsageOverview; calls: AiCall[]; period: AiUsagePeriod; scope: 'company' | 'mine' } = $props()

  const billing = $derived(overview.billing)
  const bars = $derived(dailyBars(overview))
  const peak = $derived(Math.max(...bars.map((b) => b.amount), 0))
  const money = (amount: number) => formatShown(amount, billing)
  const amountOf = (a: AiAmounts) => money(shownAmount(a, billing))
  const legend = $derived(usedProducts(overview))

  let picked = $state<AiUsageProductId | null>(null)
  let hovered = $state<string | null>(null)
  /** Opened table rows: `product:<id>` and `person:<userId>`. */
  let opened = $state<string[]>([])

  const hoveredIndex = $derived(bars.findIndex((b) => b.date === hovered))
  const hoveredBar = $derived(hoveredIndex === -1 ? null : bars[hoveredIndex]!)
  /** The readout sits beside the hovered bar: from its left edge in the left half, from its right edge in the right half. */
  const readoutPosition = $derived.by(() => {
    if (hoveredIndex === -1) return null
    const centre = ((hoveredIndex + 0.5) / bars.length) * 100
    return centre <= 50 ? { left: `${centre}%`, right: 'auto' } : { left: 'auto', right: `${100 - centre}%` }
  })

  const toggle = (key: string) => {
    opened = opened.includes(key) ? opened.filter((k) => k !== key) : [...opened, key]
  }

  const tokensOf = (a: AiAmounts) => formatTokens(a.promptTokens + a.completionTokens)
  const count = (n: number) => n.toLocaleString(getLocale())
  const dayLabel = (date: string) =>
    new Date(`${date}T00:00:00Z`).toLocaleDateString(getLocale(), { month: 'short', day: 'numeric', timeZone: 'UTC' })

  const segmentTone = (id: AiUsageProductId) => productTone(id)

  const timeOf = (at: string) =>
    new Date(at).toLocaleString(getLocale(), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' })
  const durationOf = (ms: number | null) =>
    ms === null ? '—' : ms < 1000 ? `${count(ms)} ms` : `${(ms / 1000).toLocaleString(getLocale(), { maximumFractionDigits: 1 })} s`
  const callTokens = (c: AiCall) =>
    c.promptTokens === null && c.completionTokens === null ? '—' : formatTokens((c.promptTokens ?? 0) + (c.completionTokens ?? 0))
  const OUTCOME_LABEL: Record<NonNullable<AiCall['outcome']>, () => string> = {
    ok: () => m.settings_aiusage_outcome_ok(),
    error: () => m.settings_aiusage_outcome_error(),
    cut_short: () => m.settings_aiusage_outcome_cut_short(),
  }
  const segmentFaded = (id: AiUsageProductId) => picked !== null && picked !== id

  const card = 'rounded-lg border border-border bg-card'
</script>

{#snippet amounts(a: AiAmounts)}
  <td class="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
    {amountOf(a)}
    {#if billing}<span class="block text-xs text-muted-foreground">{formatAiUsd(providerUsdOf(a))}</span>{/if}
  </td>
  <td class="px-3 py-2 text-right font-mono tabular-nums">{count(a.calls)}</td>
  <td class="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">{tokensOf(a)}</td>
{/snippet}

{#snippet head(first: string)}
  <thead class="text-xs text-muted-foreground">
    <tr class="border-b border-border">
      <th class="px-3 py-2 text-left font-medium">{first}</th>
      <th class="px-3 py-2 text-right font-medium">{billing ? m.settings_aiusage_invoiced() : m.settings_aiusage_cost()}</th>
      <th class="px-3 py-2 text-right font-medium">{m.settings_aiusage_calls()}</th>
      <th class="px-3 py-2 text-right font-medium">{m.settings_aiusage_tokens()}</th>
    </tr>
  </thead>
{/snippet}

{#snippet opener(key: string, label: string)}
  <button type="button" class="flex items-center gap-2 text-left font-medium" aria-expanded={opened.includes(key)} onclick={() => toggle(key)}>
    <span aria-hidden="true" class="w-3 text-muted-foreground">{opened.includes(key) ? '▾' : '▸'}</span>
    {label}
  </button>
{/snippet}

<div class="space-y-8" data-testid="ai-usage">
  <SettingsHeader
    title={scope === 'mine' ? m.ai_usage_mine_title() : m.settings_section_ai_usage()}
    description={scope === 'mine'
      ? m.ai_usage_mine_intro()
      : billing
      ? m.settings_aiusage_intro_billing()
      : m.settings_aiusage_intro()}
  >
    {#snippet actions()}
      <nav class="inline-flex gap-0.5 rounded-full bg-muted p-0.5" aria-label={m.settings_aiusage_period()} data-sveltekit-noscroll>
        {#each AI_USAGE_PERIODS as option (option.id)}
          <a
            href={resolve(`/settings/ai-usage?period=${option.id}`)}
            aria-current={period === option.id ? 'page' : undefined}
            class={['rounded-full px-3 py-1 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring', period === option.id ? 'surface-light font-medium' : 'text-muted-foreground hover:text-foreground']}
          >
            {periodLabel(option.id, billing)}
          </a>
        {/each}
      </nav>
    {/snippet}
  </SettingsHeader>

  {#if billing}
    <p class="text-sm text-muted-foreground" data-testid="ai-usage-billing">{billingLine(billing)}</p>
  {/if}

  <dl class="grid grid-cols-1 gap-3 sm:grid-cols-3">
    <div class="{card} p-4">
      <dt class="text-sm text-muted-foreground">{billing ? m.settings_aiusage_invoiced() : m.settings_aiusage_spend()}</dt>
      <dd class="mt-1 text-2xl font-semibold" data-testid="ai-usage-spend">{amountOf(overview.totals)}</dd>
      {#if billing}
        <dd class="text-xs text-muted-foreground" data-testid="ai-usage-provider-usd">
          {m.settings_aiusage_provider_cost({ amount: formatAiUsd(providerUsdOf(overview.totals)) })}
        </dd>
      {/if}
    </div>
    <div class="{card} p-4">
      <dt class="text-sm text-muted-foreground">{m.settings_aiusage_calls()}</dt>
      <dd class="mt-1 text-2xl font-semibold" data-testid="ai-usage-calls">{count(overview.totals.calls)}</dd>
    </div>
    <div class="{card} p-4">
      <dt class="text-sm text-muted-foreground">{m.settings_aiusage_tokens()}</dt>
      <dd class="mt-1 text-2xl font-semibold" data-testid="ai-usage-tokens">{tokensOf(overview.totals)}</dd>
      <dd class="text-xs text-muted-foreground">{m.settings_aiusage_cached({ tokens: formatTokens(overview.totals.cachedTokens) })}</dd>
    </div>
  </dl>

  {#if overview.totals.calls === 0}
    <p class="{card} p-6 text-center text-sm text-muted-foreground" data-testid="ai-usage-empty">{m.settings_aiusage_empty()}</p>
  {:else}
    <section class="space-y-3">
      <h3 class="text-sm font-semibold">{billing ? m.settings_aiusage_invoiced_per_day() : m.settings_aiusage_spend_per_day()}</h3>
      <div class="{card} p-4">
        <p class="text-xs text-muted-foreground">{m.settings_aiusage_full_height({ amount: money(peak) })}</p>
        <div class="relative mt-2">
          <div class="flex h-40 items-stretch gap-px border-b border-border sm:gap-0.5">
            {#each bars as bar (bar.date)}
              <button
                type="button"
                class="flex min-w-0 flex-1 flex-col-reverse items-center gap-0.5 rounded-t-sm hover:bg-muted/60"
                aria-label={`${dayLabel(bar.date)}: ${money(bar.amount)}`}
                data-testid="ai-usage-day"
                onmouseenter={() => (hovered = bar.date)}
                onmouseleave={() => (hovered = null)}
                onfocus={() => (hovered = bar.date)}
                onblur={() => (hovered = null)}
              >
                {#each bar.segments as segment (segment.id)}
                  <span
                    class={['block w-full max-w-6 shrink transition-opacity last:rounded-t-sm', segmentFaded(segment.id) && 'opacity-20']}
                    style:background-color={segmentTone(segment.id)}
                    style:height={`${(segment.amount / peak) * 100}%`}
                  ></span>
                {/each}
              </button>
            {/each}
          </div>
          <!-- The hovered day's readout floats over the bars (out of the flow): nothing below or above it moves. -->
          <div role="status" class="sr-only">
            {#if hoveredBar}{dayLabel(hoveredBar.date)}: {money(hoveredBar.amount)}{/if}
          </div>
          {#if hoveredBar && readoutPosition}
            <div
              class="pointer-events-none absolute top-0 z-10 w-max max-w-64 rounded-md bg-popover p-2.5 text-xs text-popover-foreground shadow-md ring-1 ring-foreground/10"
              style:left={readoutPosition.left}
              style:right={readoutPosition.right}
              aria-hidden="true"
              data-testid="ai-usage-day-detail"
            >
              <p class="flex justify-between gap-4 font-medium">
                <span>{dayLabel(hoveredBar.date)}</span>
                <span class="font-mono tabular-nums">{money(hoveredBar.amount)}</span>
              </p>
              {#if hoveredBar.segments.length > 0}
                <ul class="mt-1.5 flex flex-col gap-1">
                  {#each [...hoveredBar.segments].sort((a, b) => b.amount - a.amount) as segment (segment.id)}
                    <li class="flex items-center gap-2">
                      <span class="size-2 shrink-0 rounded-full" style:background-color={segmentTone(segment.id)}></span>
                      <span class="min-w-0 flex-1 truncate text-muted-foreground">{segment.label}</span>
                      <span class="font-mono tabular-nums">{money(segment.amount)}</span>
                    </li>
                  {/each}
                </ul>
              {/if}
            </div>
          {/if}
        </div>
        <div class="mt-1 flex justify-between text-xs text-muted-foreground">
          <span>{dayLabel(bars[0]!.date)}</span>
          <span>{dayLabel(bars.at(-1)!.date)}</span>
        </div>
        <div class="mt-3 flex flex-wrap gap-1.5" aria-label={m.settings_aiusage_mark_product()} role="group">
          {#each legend as product (product.id)}
            <Button
              variant={picked === product.id ? 'secondary' : 'ghost'}
              size="xs"
              aria-pressed={picked === product.id}
              onclick={() => (picked = picked === product.id ? null : product.id)}
            >
              <span class={['size-2 rounded-full', segmentFaded(product.id) && 'opacity-20']} style:background-color={segmentTone(product.id)}></span>
              {usageProductLabel(product.id)}
              <span class="font-mono text-muted-foreground">{amountOf(product)}</span>
            </Button>
          {/each}
        </div>
      </div>
    </section>
  {/if}

  <section class="space-y-3" data-testid="ai-usage-products">
    <h3 class="text-sm font-semibold">{m.settings_aiusage_products()}</h3>
    <div class="{card} overflow-x-auto">
      <table class="w-full text-sm">
        {@render head(m.settings_aiusage_product())}
        <tbody>
          {#each overview.products as product (product.id)}
            <tr class={['border-b border-border last:border-0', product.calls === 0 && 'text-muted-foreground']} data-testid="ai-usage-product-row">
              <td class="px-3 py-2">{@render opener(`product:${product.id}`, usageProductLabel(product.id))}</td>
              {@render amounts(product)}
            </tr>
            {#if opened.includes(`product:${product.id}`)}
              {#each product.tasks.filter((t) => t.calls > 0) as task (task.id)}
                <tr class="border-b border-border bg-muted/40 last:border-0" data-testid="ai-usage-sub-row">
                  <td class="py-2 pr-3 pl-8">{usageTaskLabel(task.id)}</td>
                  {@render amounts(task)}
                </tr>
              {:else}
                <tr class="border-b border-border bg-muted/40 last:border-0">
                  <td class="py-2 pr-3 pl-8 text-muted-foreground" colspan="4">{m.settings_aiusage_no_calls()}</td>
                </tr>
              {/each}
            {/if}
          {/each}
        </tbody>
      </table>
    </div>
  </section>

  {#if scope === 'company' && overview.people.length > 0}
    <section class="space-y-3" data-testid="ai-usage-people">
      <h3 class="text-sm font-semibold">{m.settings_aiusage_people()}</h3>
      <div class="{card} overflow-x-auto">
        <table class="w-full text-sm">
          {@render head(m.settings_aiusage_name())}
          <tbody>
            {#each overview.people as person (person.userId)}
              <tr class="border-b border-border last:border-0">
                <td class="px-3 py-2">
                  <div class="flex items-center gap-2">
                    {@render opener(`person:${person.userId}`, person.name)}
                    {#if person.kind === 'coworker'}
                      <span class="rounded-full border border-border px-2 text-xs text-muted-foreground">{m.settings_aiusage_ai_coworker()}</span>
                    {/if}
                  </div>
                </td>
                {@render amounts(person)}
              </tr>
              {#if opened.includes(`person:${person.userId}`)}
                {#each person.products as product (product.id)}
                  <tr class="border-b border-border bg-muted/40 last:border-0" data-testid="ai-usage-sub-row">
                    <td class="py-2 pr-3 pl-8">{usageProductLabel(product.id)}</td>
                    {@render amounts(product)}
                  </tr>
                {/each}
              {/if}
            {/each}
          </tbody>
        </table>
      </div>
    </section>
  {/if}

  {#if overview.models.length > 0}
    <section class="space-y-3" data-testid="ai-usage-models">
      <h3 class="text-sm font-semibold">{m.settings_aiusage_models()}</h3>
      <div class="{card} overflow-x-auto">
        <table class="w-full text-sm">
          {@render head(m.settings_aiusage_model())}
          <tbody>
            {#each overview.models as model (model.model)}
              <tr class="border-b border-border last:border-0">
                <td class="px-3 py-2 font-mono text-xs">
                  {#if model.model === null}<span class="font-sans text-muted-foreground">{m.settings_aiusage_not_recorded()}</span>{:else}{model.model}{/if}
                </td>
                {@render amounts(model)}
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    </section>
  {/if}
  <section class="space-y-3" data-testid="ai-usage-log">
    <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <h3 class="text-sm font-semibold">{m.settings_aiusage_log()}</h3>
      <p class="text-xs text-muted-foreground">{m.settings_aiusage_log_note({ count: count(calls.length) })}</p>
    </div>
    {#if calls.length === 0}
      <p class="{card} p-6 text-center text-sm text-muted-foreground" data-testid="ai-usage-log-empty">{m.settings_aiusage_log_empty()}</p>
    {:else}
      <div class="{card} max-h-[32rem] overflow-auto">
        <table class="w-full text-sm">
          <thead class="sticky top-0 bg-card text-xs text-muted-foreground">
            <tr class="border-b border-border">
              <th class="px-3 py-2 text-left font-medium whitespace-nowrap">{m.settings_aiusage_log_time()}</th>
              {#if scope === 'company'}<th class="px-3 py-2 text-left font-medium">{m.settings_aiusage_name()}</th>{/if}
              <th class="px-3 py-2 text-left font-medium">{m.settings_aiusage_log_task()}</th>
              <th class="px-3 py-2 text-left font-medium">{m.settings_aiusage_model()}</th>
              <th class="px-3 py-2 text-left font-medium">{m.settings_aiusage_log_outcome()}</th>
              <th class="px-3 py-2 text-right font-medium">{m.settings_aiusage_log_duration()}</th>
              <th class="px-3 py-2 text-right font-medium">{m.settings_aiusage_cost()}</th>
              <th class="px-3 py-2 text-right font-medium">{m.settings_aiusage_tokens()}</th>
            </tr>
          </thead>
          <tbody>
            {#each calls as call, i (`${call.at}:${call.userId}:${i}`)}
              <tr class="border-b border-border align-top last:border-0" data-testid="ai-usage-log-row">
                <td class="px-3 py-2 font-mono text-xs whitespace-nowrap text-muted-foreground" title={call.traceId ?? undefined}>{timeOf(call.at)}</td>
                {#if scope === 'company'}<td class="px-3 py-2 whitespace-nowrap">{call.name}</td>{/if}
                <td class="px-3 py-2">
                  {usageTaskLabel(call.task)}
                  {#if call.error}
                    <span class="block text-xs break-words text-destructive" data-testid="ai-usage-log-error">{call.error}</span>
                  {/if}
                </td>
                <td class="px-3 py-2 font-mono text-xs break-all">
                  {#if call.model === null}<span class="font-sans text-muted-foreground">{m.settings_aiusage_not_recorded()}</span>{:else}{call.model}{/if}
                </td>
                <td class={['px-3 py-2 whitespace-nowrap', call.outcome !== null && call.outcome !== 'ok' && 'text-destructive']}>
                  {call.outcome === null ? '—' : OUTCOME_LABEL[call.outcome]()}{#if call.attempt !== null && call.attempt > 1}<span class="text-muted-foreground">&nbsp;· {m.settings_aiusage_log_attempt({ attempt: call.attempt })}</span>{/if}
                </td>
                <td class="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">{durationOf(call.durationMs)}</td>
                <td class="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">{formatAiUsd(call.costUsd)}</td>
                <td class="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">{callTokens(call)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  </section>
</div>
