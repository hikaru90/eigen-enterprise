<script lang="ts">
  import { resolve } from '$app/paths'
  import type { AiBilling } from '$lib/ai-usage/billing'
  import type { AiUsageToday } from '$lib/ai-usage/usage'
  import { formatShown, productTone, topProductBars, type ProductBar } from '$lib/ai-usage/view'
  import type { MyAiUsageOutput } from '$lib/kernel/member-ai-cap-tools'
  import AiUsageMeter from '$lib/components/ai-usage-meter.svelte'
  import { Button } from '$lib/components/ui/button'
  import * as Popover from '$lib/components/ui/popover'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * The chat's AI usage pill (wish 2e5c0e37): a click opens a dropdown with today's use
   * against the cap and an overview of what used the most today — horizontal bars per product,
   * in the usage chart's colours (owner 12-21; GET /api/assistant/usage?breakdown=1 →
   * settings.my_ai_usage {breakdown}). The task-by-task detail and the call log live on the full
   * usage page ("All my AI usage"). The bars' area has a fixed height, so loading never moves it.
   */
  let {
    usage,
    testid,
    class: className = '',
    fetcher = fetch,
    align = 'end',
    side = 'bottom',
  }: {
    usage: AiUsageToday
    testid: string
    class?: string
    fetcher?: typeof fetch
    /** Where the dropdown opens: the header pill sits right (end, below), the footer pill left (start, above). */
    align?: 'start' | 'end'
    side?: 'top' | 'bottom'
  } = $props()

  let open = $state(false)
  /** At most this many bars; the area is sized for exactly this many, so nothing shifts. */
  const TOP = 5
  let bars = $state<ProductBar[] | null>(null)
  let billing = $state<AiBilling | null>(null)
  let failed = $state(false)

  async function loadBreakdown() {
    failed = false
    try {
      const res = await fetcher('/api/assistant/usage?breakdown=1', { headers: { accept: 'application/json' } })
      if (!res.ok) throw new Error(`usage breakdown read failed: HTTP ${res.status}`)
      const out = (await res.json()) as MyAiUsageOutput
      if (!out.breakdown) throw new Error('usage breakdown missing in the answer')
      bars = topProductBars(out.breakdown, TOP)
      billing = out.breakdown.billing
    } catch (err) {
      console.error('[assistant] usage breakdown read failed', err)
      bars = null
      failed = true
    }
  }

  function onOpenChange(next: boolean) {
    if (next) void loadBreakdown()
  }
</script>

<Popover.Root bind:open {onOpenChange}>
  <Popover.Trigger
    class={[
      'surface-light inline-flex shrink-0 cursor-pointer flex-row items-center rounded-full outline-none focus-visible:ring-1 focus-visible:ring-ring',
      className,
    ]}
    aria-label={m.ui_ai_usage_pill_label()}
    data-testid="{testid}-link"
  >
    <AiUsageMeter {usage} variant="compact" {testid} />
  </Popover.Trigger>
  <Popover.Content {align} {side} sideOffset={6} class="w-80 gap-0 rounded-2xl p-0 text-sm" data-testid="{testid}-dropdown">
    <div class="p-4">
      <AiUsageMeter {usage} variant="full" testid="{testid}-detail" />
    </div>
    <div class="flex flex-col gap-3 border-t border-border p-4">
      <p class="text-xs font-medium text-muted-foreground">{m.ui_ai_usage_pill_by_task()}</p>
      <!-- Five rows of 2.25rem with 0.5rem gaps: the same height loading, empty or full. -->
      <div class="h-[13.25rem]" data-testid="{testid}-breakdown-area">
        {#if failed}
          <p class="text-destructive" data-testid="{testid}-breakdown-failed">{m.ui_ai_usage_pill_failed()}</p>
        {:else if bars === null}
          <p class="text-muted-foreground">{m.ui_ai_usage_pill_loading()}</p>
        {:else if bars.length === 0}
          <p class="text-muted-foreground">{m.ui_ai_usage_pill_nothing()}</p>
        {:else}
          <ul class="flex flex-col gap-2" data-testid="{testid}-breakdown">
            {#each bars as bar (bar.id)}
              <li class="flex h-9 flex-col justify-center gap-1" title={m.ui_ai_usage_pill_calls({ count: bar.calls })}>
                <div class="flex flex-row items-baseline justify-between gap-3 leading-4">
                  <span class="min-w-0 truncate">{bar.label}</span>
                  <span class="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">{formatShown(bar.amount, billing)}</span>
                </div>
                <div class="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                  <div
                    class="h-full rounded-full"
                    style:width={`${Math.max(2, Math.round(bar.share * 100))}%`}
                    style:background-color={productTone(bar.id)}
                  ></div>
                </div>
              </li>
            {/each}
          </ul>
        {/if}
      </div>
    </div>
    <div class="flex flex-row flex-wrap items-center gap-2 border-t border-border p-4">
      <Button href={resolve('/settings/ai-usage')} variant="secondary" data-testid="{testid}-all">
        {m.ui_ai_usage_pill_all()}
      </Button>
      <Button href={resolve('/settings/llm')} variant="ghost" data-testid="{testid}-settings">
        {m.ui_ai_usage_pill_settings()}
      </Button>
    </div>
  </Popover.Content>
</Popover.Root>
