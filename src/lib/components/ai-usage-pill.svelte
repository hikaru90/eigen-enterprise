<script lang="ts">
  import { resolve } from '$app/paths'
  import { formatAiEur } from '$lib/ai-usage/billing'
  import { formatAiUsd, usageTaskLines, type AiUsageToday, type UsageTaskLine } from '$lib/ai-usage/usage'
  import type { MyAiUsageOutput } from '$lib/kernel/member-ai-cap-tools'
  import AiUsageMeter from '$lib/components/ai-usage-meter.svelte'
  import { Button } from '$lib/components/ui/button'
  import * as Popover from '$lib/components/ui/popover'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * The chat's AI usage pill (wish 2e5c0e37): a click opens a dropdown with today's use
   * against the cap and today's breakdown by task (GET /api/assistant/usage?breakdown=1 →
   * settings.my_ai_usage {breakdown}); links to the full usage page and the AI settings.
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
  let lines = $state<UsageTaskLine[] | null>(null)
  let failed = $state(false)

  async function loadBreakdown() {
    failed = false
    try {
      const res = await fetcher('/api/assistant/usage?breakdown=1', { headers: { accept: 'application/json' } })
      if (!res.ok) throw new Error(`usage breakdown read failed: HTTP ${res.status}`)
      const out = (await res.json()) as MyAiUsageOutput
      if (!out.breakdown) throw new Error('usage breakdown missing in the answer')
      lines = usageTaskLines(out.breakdown)
    } catch (err) {
      console.error('[assistant] usage breakdown read failed', err)
      lines = null
      failed = true
    }
  }

  function onOpenChange(next: boolean) {
    if (next) void loadBreakdown()
  }

  const amount = (l: UsageTaskLine) => (l.invoicedEur !== undefined ? formatAiEur(l.invoicedEur) : formatAiUsd(l.costUsd))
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
    <div class="flex flex-col gap-2 border-t border-border p-4">
      <p class="text-xs font-medium text-muted-foreground">{m.ui_ai_usage_pill_by_task()}</p>
      {#if failed}
        <p class="text-destructive" data-testid="{testid}-breakdown-failed">{m.ui_ai_usage_pill_failed()}</p>
      {:else if lines === null}
        <p class="text-muted-foreground">{m.ui_ai_usage_pill_loading()}</p>
      {:else if lines.length === 0}
        <p class="text-muted-foreground">{m.ui_ai_usage_pill_nothing()}</p>
      {:else}
        <ul class="flex max-h-56 flex-col gap-1.5 overflow-y-auto" data-testid="{testid}-breakdown">
          {#each lines as line (line.key)}
            <li class="flex flex-row items-baseline justify-between gap-3">
              <span class="min-w-0 truncate">{line.label}</span>
              <span class="shrink-0 tabular-nums text-muted-foreground">
                {amount(line)} · {m.ui_ai_usage_pill_calls({ count: line.calls })}
              </span>
            </li>
          {/each}
        </ul>
      {/if}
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
