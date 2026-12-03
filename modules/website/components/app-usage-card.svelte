<script lang="ts" module>
  export type UsageMetric =
    { available: true; bytes: number } | { available: false; reason: string }

  /** website.app_usage's answer ($lib/server/ee/usage.ts). */
  export type AppUsageView = {
    workload: string
    unit: string | null
    state: string | null
    since: string | null
    memory: { current: UsageMetric; peak: UsageMetric }
    network: { ingress: UsageMetric; egress: UsageMetric }
    readAt: string
  }

  const UNITS = ['B', 'KB', 'MB', 'GB', 'TB']

  export function formatBytes(bytes: number): string {
    let v = bytes
    let i = 0
    while (v >= 1024 && i < UNITS.length - 1) {
      v /= 1024
      i++
    }
    return `${i === 0 ? v : v.toFixed(v >= 100 ? 0 : 1)} ${UNITS[i]}`
  }
</script>

<script lang="ts">
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import * as Card from '$lib/components/ui/card'
  import type { ErrorReport } from '$lib/errors/agent-report'
  import { m } from '$lib/paraglide/messages.js'

  let { usage, usageError }: { usage: AppUsageView | null; usageError: ErrorReport | null } =
    $props()

  const rows = $derived(
    usage
      ? [
          { label: m.website_usage_memory_now(), metric: usage.memory.current },
          { label: m.website_usage_memory_peak(), metric: usage.memory.peak },
          { label: m.website_usage_traffic_in(), metric: usage.network.ingress },
          { label: m.website_usage_traffic_out(), metric: usage.network.egress },
        ]
      : [],
  )
</script>

<Card.Root class="mt-6" data-testid="app-usage">
  <Card.Header>
    <Card.Title>{m.website_usage_title()}</Card.Title>
    {#if usage?.since}
      <Card.Description>{m.website_usage_since({ since: usage.since })}</Card.Description>
    {/if}
  </Card.Header>
  <Card.Content>
    {#if usageError}
      <ErrorNotice {...usageError} />
    {:else if usage}
      <dl class="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {#each rows as row (row.label)}
          <div class="rounded-md border border-border p-3">
            <dt class="text-xs text-muted-foreground">{row.label}</dt>
            {#if row.metric.available}
              <dd class="mt-1 text-lg font-semibold tabular-nums">
                {formatBytes(row.metric.bytes)}
              </dd>
            {:else}
              <dd class="mt-1 text-sm">
                {m.website_usage_not_available()}
                <span class="block text-xs text-muted-foreground">{row.metric.reason}</span>
              </dd>
            {/if}
          </div>
        {/each}
      </dl>
    {/if}
  </Card.Content>
</Card.Root>
