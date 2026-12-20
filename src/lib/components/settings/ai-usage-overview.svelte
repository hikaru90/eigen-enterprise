<script lang="ts">
  import { resolve } from '$app/paths'
  import { billingLine } from '$lib/ai-usage/billing'
  import { USAGE_PRODUCT_IDS, usageProductLabel, usageTaskLabel, type AiAmounts, type AiUsageOverview, type AiUsageProductId } from '$lib/ai-usage/overview'
  import { formatAiUsd, formatTokens } from '$lib/ai-usage/usage'
  import { AI_USAGE_PERIODS, dailyBars, formatShown, periodLabel, providerUsdOf, shownAmount, usedProducts, type AiUsagePeriod } from '$lib/ai-usage/view'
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
   */
  let { overview, period, scope }: { overview: AiUsageOverview; period: AiUsagePeriod; scope: 'company' | 'mine' } = $props()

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

  const hoveredBar = $derived(bars.find((b) => b.date === hovered) ?? null)

  const toggle = (key: string) => {
    opened = opened.includes(key) ? opened.filter((k) => k !== key) : [...opened, key]
  }

  const tokensOf = (a: AiAmounts) => formatTokens(a.promptTokens + a.completionTokens)
  const count = (n: number) => n.toLocaleString(getLocale())
  const dayLabel = (date: string) =>
    new Date(`${date}T00:00:00Z`).toLocaleDateString(getLocale(), { month: 'short', day: 'numeric', timeZone: 'UTC' })

  // Muted design tokens (softened toward grey), stable per product by its place in the display
  // order; past six hues the cycle repeats lighter. The unattributed bucket stays plain grey.
  const HUES = ['--tone-blue', '--tone-green', '--tone-coral', '--tone-yellow', '--tone-taupe', '--tone-ice']
  const productTone = (id: AiUsageProductId): string => {
    const i = USAGE_PRODUCT_IDS.indexOf(id)
    if (i === USAGE_PRODUCT_IDS.length - 1) return 'var(--tone-grey)'
    const strength = i < HUES.length ? 75 : 45
    return `color-mix(in oklab, var(${HUES[i % HUES.length]}) ${strength}%, var(--tone-grey))`
  }
  const segmentTone = (id: AiUsageProductId) => productTone(id)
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
        <div class="flex justify-between gap-3 text-xs text-muted-foreground">
          <span>{m.settings_aiusage_full_height({ amount: money(peak) })}</span>
          <span class="min-h-4 text-right" role="status" data-testid="ai-usage-day-detail">
            {#if hoveredBar}
              {dayLabel(hoveredBar.date)}: {money(hoveredBar.amount)}{#each hoveredBar.segments as segment (segment.id)}
                &nbsp;· {segment.label} {money(segment.amount)}
              {/each}
            {/if}
          </span>
        </div>
        <div class="mt-2 flex h-40 items-stretch gap-px border-b border-border sm:gap-0.5">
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
</div>
