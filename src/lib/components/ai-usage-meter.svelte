<script lang="ts">
  import { formatAiEur } from '$lib/ai-usage/billing'
  import { formatAiUsd, usageMeter, usageSentence, type AiUsageToday } from '$lib/ai-usage/usage'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * A person's AI use today against the company's daily cap per member (proposal 30a8d920),
   * from settings.my_ai_usage. Below 80 % of the cap the bar is ink; from 80 % it turns red
   * (the red zone); at the cap it says the cap is reached. No cap and exempt (owner, admins)
   * are said plainly. `compact` is the assistant panel's pill; `full` is Settings → AI provider.
   */
  let {
    usage,
    variant = 'full',
    testid = 'ai-usage-meter',
  }: { usage: AiUsageToday; variant?: 'compact' | 'full'; testid?: string } = $props()

  const meter = $derived(usageMeter(usage))
  const sentence = $derived(usageSentence(meter))
  const red = $derived(meter.kind === 'capped' && meter.zone !== 'ok')
  const resets = $derived(
    new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(new Date(usage.resetsAt)),
  )
</script>

{#if variant === 'compact'}
  <span
    class={[
      'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[13px] tabular-nums',
      // The pill around it (ai-usage-pill's trigger) is the lit surface; the meter only tints when red.
      red ? 'bg-destructive/10 text-destructive' : 'text-foreground',
    ]}
    title={sentence}
    data-testid={testid}
    data-zone={meter.kind === 'capped' ? meter.zone : meter.kind}
  >
    <span class="sr-only">{sentence}</span>
    <span aria-hidden="true" class="inline-flex items-center gap-1.5">
      {#if meter.kind === 'capped'}
        <span class="relative h-1.5 w-10 overflow-hidden rounded-full bg-foreground/15">
          <span
            class={['absolute inset-y-0 left-0 rounded-full', red ? 'bg-destructive' : 'bg-foreground']}
            style="width: {Math.max(4, Math.round(meter.share * 100))}%"
          ></span>
        </span>
        {meter.spent} / {meter.cap}
      {:else}
        {m.ui_ai_usage_spent_today({ spent: meter.spent })}
      {/if}
    </span>
  </span>
{:else}
  <div class="space-y-2" data-testid={testid} data-zone={meter.kind === 'capped' ? meter.zone : meter.kind}>
    <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-sm">
      <span class="font-medium">{m.ui_ai_usage_title()}</span>
      <span class={['tabular-nums', red ? 'text-destructive' : 'text-foreground']}>
        {#if meter.kind === 'capped'}
          {m.ui_ai_usage_spent_of_cap({ spent: meter.spent, cap: meter.cap })}
        {:else}
          {meter.spent}
        {/if}
      </span>
    </div>
    {#if meter.kind === 'capped'}
      <div
        class="relative h-2 overflow-hidden rounded-full bg-muted"
        role="meter"
        aria-label={m.ui_ai_usage_meter_label()}
        aria-valuemin={0}
        aria-valuemax={usage.capUsd ?? 0}
        aria-valuenow={Math.min(usage.spentUsd, usage.capUsd ?? 0)}
        aria-valuetext={sentence}
      >
        <!-- The red zone: the last 20 % of the cap. -->
        <span class="absolute inset-y-0 right-0 w-1/5 bg-destructive/15" aria-hidden="true"></span>
        <span
          class={['absolute inset-y-0 left-0 rounded-full', red ? 'bg-destructive' : 'bg-foreground']}
          style="width: {Math.round(meter.share * 100)}%"
          aria-hidden="true"
        ></span>
      </div>
      <p class={['text-sm', red ? 'text-destructive' : 'text-muted-foreground']} data-testid="{testid}-note">
        {#if meter.zone === 'over'}
          {m.ui_ai_usage_cap_reached({ resets })}
        {:else}
          {m.ui_ai_usage_left_today({ left: meter.left, resets })}
        {/if}
      </p>
    {:else if meter.kind === 'exempt'}
      <p class="text-sm text-muted-foreground" data-testid="{testid}-note">
        {m.ui_ai_usage_exempt({ cap: meter.cap })}
      </p>
    {:else}
      <p class="text-sm text-muted-foreground" data-testid="{testid}-note">
        {m.ui_ai_usage_no_cap()}
      </p>
    {/if}
    {#if usage.invoiced}
      {@const inv = usage.invoiced}
      <p class="text-sm text-muted-foreground" data-testid="{testid}-invoiced">
        {m.ui_ai_usage_invoiced({
          invoiced: formatAiEur(inv.invoicedEur),
          provider: formatAiUsd(inv.providerUsd),
          markup: inv.billing.markup,
          rate: inv.billing.usdToEur,
          day: inv.billing.rateDay,
        })}
      </p>
    {/if}
  </div>
{/if}
