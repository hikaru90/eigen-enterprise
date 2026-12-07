<script lang="ts">
  import { onMount } from 'svelte'
  /* eslint-disable svelte/no-navigation-without-resolve -- the module filter is resolve() + a query string */
  import { SvelteMap } from 'svelte/reactivity'
  import { resolve } from '$app/paths'
  import {
    callTimestampBounds,
    chooseActivitySpendBucketUnit,
    computeActivitySpendSpan,
    fillActivitySpendBuckets,
    startOfUtcPeriod,
    utcDateKey,
    type ActivitySpendBucket,
  } from '$lib/activity/spend-chart'
  import AiDateRangePicker from '$lib/components/ai-date-range-picker.svelte'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import SectionHeader from '$lib/components/page/section-header.svelte'
  import { Button } from '$lib/components/ui/button'
  import * as Card from '$lib/components/ui/card'
  import { m } from '$lib/paraglide/messages.js'
  import { formatActivityCredits } from '$lib/pricing/credits'
  import { docTitle } from '$lib/shell/title'
  import { nextSort, type SortState } from '$lib/table/sort'
  import SortableHead from '$lib/table/sortable-head.svelte'
  import {
    activityCallRows,
    groupProviderLabel,
    type ActivityCallCol,
    type ActivityCallRow,
  } from './activity-calls'
  import ActivitySpendChart from './activity-spend-chart.svelte'

  let { data } = $props()

  let fromDate = $state<string | null>(data.from)
  let toDate = $state<string | null>(data.to)

  const dayFormat = new Intl.DateTimeFormat(undefined, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  })
  const timeFormat = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' })
  /** Days group in UTC (server); the label names that UTC day. */
  const dayLabel = (day: string) => dayFormat.format(new Date(`${day}T12:00:00Z`))
  const timeLabel = (iso: string) => timeFormat.format(new Date(iso))
  const chip = (on: boolean) =>
    `rounded-full border px-2.5 py-1 text-xs transition-colors outline-none focus-visible:ring-2 -ring ${
      on
        ? 'border-foreground bg-foreground text-background'
        : 'border-border text-foreground/70 hover:text-foreground'
    }`
  const gatewayProviderSet = $derived(new Set<string>(data.gatewayProviders))
  let allCalls = $state<ActivityCallRow[]>([])
  let isLoading = $state(true)
  let loadError = $state('')
  let expandedGroups = $state<Record<string, boolean>>({})
  let currentPage = $state(1)

  const PAGE_SIZE = 20

  function toggleGroup(groupId: string) {
    expandedGroups = { ...expandedGroups, [groupId]: !expandedGroups[groupId] }
  }

  function formatDuration(ms: number | null | undefined): string {
    if (ms == null) return '\u2014'
    if (ms < 1000) return `${ms}ms`
    return `${(ms / 1000).toFixed(2)}s`
  }

  function totalDurationMs(calls: ActivityCallRow[]): number | null {
    let total = 0
    let hasAny = false
    for (const c of calls) {
      if (c.durationMs != null) {
        total += c.durationMs
        hasAny = true
      }
    }
    return hasAny ? total : null
  }

  const timeFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' })

  function formatDate(value: unknown): string {
    if (value instanceof Date) return timeFmt.format(value)
    if (typeof value === 'string' || typeof value === 'number') {
      const d = new Date(value)
      if (!Number.isNaN(d.getTime())) return timeFmt.format(d)
    }
    return String(value)
  }

  // --- Derived: filter calls by date range ---
  const filteredCalls = $derived(
    allCalls.filter((c) => {
      const d = new Date(c.createdAt)
      if (fromDate && d < new Date(fromDate)) return false
      if (toDate && d > new Date(toDate)) return false
      return true
    }),
  )

  // --- Derived: grouped, or one row per call when a column is sorted ---
  let sort = $state<SortState<ActivityCallCol>>(null)
  function sortBy(key: ActivityCallCol) {
    sort = nextSort(sort, key)
    currentPage = 1
  }
  const grouped = $derived(activityCallRows(filteredCalls, sort))

  // --- Derived: client-side pagination ---
  const totalPages = $derived(Math.max(1, Math.ceil(grouped.length / PAGE_SIZE)))

  const pagedGroups = $derived.by(() => {
    const safePage = Math.min(currentPage, totalPages)
    const startIdx = (safePage - 1) * PAGE_SIZE
    return grouped.slice(startIdx, startIdx + PAGE_SIZE)
  })

  // --- Derived: totals ---
  const pageTotals = $derived.by(() => {
    let base = 0
    let markup = 0
    let total = 0
    for (const g of pagedGroups) {
      for (const c of g.calls) {
        base += Number(c.baseCostUsd)
        markup += Number(c.markupUsd)
        total += Number(c.totalCostUsd)
      }
    }
    return {
      baseCostUsd: base.toFixed(6),
      markupUsd: markup.toFixed(6),
      totalCostUsd: total.toFixed(6),
    }
  })

  const overallTotals = $derived.by(() => {
    let base = 0
    let markup = 0
    let total = 0
    for (const c of filteredCalls) {
      if (gatewayProviderSet.has(c.provider) && Number(c.totalCostUsd) > 0) {
        base += Number(c.baseCostUsd)
        markup += Number(c.markupUsd)
        total += Number(c.totalCostUsd)
      }
    }
    return {
      baseCostUsd: base.toFixed(6),
      markupUsd: markup.toFixed(6),
      totalCostUsd: total.toFixed(6),
    }
  })

  const showOverall = $derived(Number(overallTotals.totalCostUsd) > 0)

  // --- Derived: spend series (client-side) ---
  const spendSeries = $derived.by(() => {
    const gatewayCalls = filteredCalls.filter(
      (c) => gatewayProviderSet.has(c.provider) && Number(c.totalCostUsd) > 0,
    )
    if (gatewayCalls.length === 0) return null

    const { earliest: earliestCallAt, latest: latestCallAt } = callTimestampBounds(gatewayCalls)
    const allTime = !fromDate && !toDate

    const span = computeActivitySpendSpan({
      from: fromDate ? new Date(fromDate) : null,
      to: toDate ? new Date(toDate) : null,
      earliestCallAt: allTime || !fromDate ? earliestCallAt : null,
      latestCallAt: allTime || !toDate ? latestCallAt : null,
    })
    const unit = chooseActivitySpendBucketUnit(span.spanDays)

    const byPeriod = new SvelteMap<string, { totalCostUsd: number; callCount: number }>()
    for (const c of gatewayCalls) {
      const d = new Date(c.createdAt)
      const periodDate = startOfUtcPeriod(d, unit)
      const key = utcDateKey(periodDate)
      const existing = byPeriod.get(key) ?? { totalCostUsd: 0, callCount: 0 }
      existing.totalCostUsd += Number(c.totalCostUsd)
      existing.callCount += 1
      byPeriod.set(key, existing)
    }

    const distinctGroupIds = new Set(filteredCalls.map((c) => c.groupId ?? `__ungrouped__${c.id}`))
    const totalGroups = distinctGroupIds.size
    const totalCalls = gatewayCalls.length

    const normalized: ActivitySpendBucket[] = []
    for (const [key, val] of byPeriod) {
      normalized.push({
        periodStart: key,
        totalCostUsd: val.totalCostUsd.toFixed(6),
        callCount: val.callCount,
        groupCount: totalCalls > 0 ? Math.round((val.callCount / totalCalls) * totalGroups) : 0,
      })
    }

    const buckets = fillActivitySpendBuckets(normalized, span.from, span.to, unit)
    return { unit, buckets, totalGroups }
  })

  // --- Derived: display labels ---
  const pageTotalCredits = $derived(formatActivityCredits(pageTotals.totalCostUsd))

  // --- Fetch all data once on mount ---
  onMount(async () => {
    try {
      const res = await fetch('/api/activity', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: null, to: null, returnAll: true }),
      })
      if (res.ok) {
        const json = (await res.json()) as { calls?: ActivityCallRow[] }
        allCalls = json.calls ?? []
      } else {
        loadError = await res.text()
      }
    } catch (e) {
      loadError = e instanceof Error ? e.message : String(e)
    } finally {
      isLoading = false
    }
  })
</script>

<svelte:head>
  <title>{docTitle(m.chat_tab_activity(), m.chat_panel_label())}</title>
</svelte:head>

<SectionHeader
  title={m.chat_tab_activity()}
  description={m.chat_activity_line()}
/>

<section class="mt-6" aria-label={m.chat_activity_log()} data-testid="activity-log">
  {#if data.modules.length > 1}
    <nav
      class="mb-4 flex flex-wrap gap-1.5"
      aria-label={m.chat_activity_filter()}
      data-testid="activity-filter"
    >
      <a
        href={resolve('/(nucleus)/assistant/activity')}
        aria-current={data.module === null ? 'page' : undefined}
        class={chip(data.module === null)}>{m.chat_activity_all()}</a
      >
      {#each data.modules as mod (mod.id)}
        <a
          href={`${resolve('/(nucleus)/assistant/activity')}?module=${encodeURIComponent(mod.id)}`}
          aria-current={data.module === mod.id ? 'page' : undefined}
          data-testid="activity-filter-{mod.id}"
          class={chip(data.module === mod.id)}>{mod.label}</a
        >
      {/each}
    </nav>
  {/if}

  {#if data.log.length === 0}
    <p
      class="rounded-lg border border-border px-4 py-3 text-sm text-muted-foreground"
      data-testid="activity-log-empty"
    >
      {m.chat_activity_empty()}
    </p>
  {:else}
    <div class="flex flex-col gap-6">
      {#each data.log as group (group.day)}
        <section aria-label={dayLabel(group.day)} data-testid="activity-day">
          <h2 class="mb-2 text-[13px] font-medium text-foreground/70">{dayLabel(group.day)}</h2>
          <ul class="divide-y divide-border overflow-hidden rounded-lg border border-border">
            {#each group.entries as entry (entry.id)}
              <li class="px-4 py-2.5 text-sm" data-testid="activity-entry">
                <details class="group">
                  <summary
                    class="flex min-w-0 cursor-pointer list-none items-center gap-3 outline-none focus-visible:ring-2 -ring [&::-webkit-details-marker]:hidden"
                  >
                    <span
                      class="w-16 shrink-0 text-xs whitespace-nowrap text-muted-foreground tabular-nums"
                      >{timeLabel(entry.ts)}</span
                    >
                    <span class="min-w-0 flex-1 truncate">
                      <span class="font-medium">{entry.actor}</span>
                      <span class="text-foreground/80">· {entry.text}</span>
                    </span>
                    <span
                      class="hidden shrink-0 rounded-full border border-border px-2 py-0.5 text-xs text-foreground/60 sm:inline"
                      >{entry.moduleLabel}</span
                    >
                    {#if entry.outcome === 'done'}
                      <span class="shrink-0 text-xs text-emerald-700 dark:text-emerald-400"
                        >{m.chat_step_done()}</span
                      >
                    {:else if entry.outcome === 'failed'}
                      <span class="shrink-0 text-xs text-destructive">{m.chat_activity_didnt_work()}</span>
                    {/if}
                  </summary>
                  <ul
                    class="mt-2 ml-19 space-y-0.5 text-xs text-muted-foreground"
                    data-testid="activity-details"
                  >
                    {#each entry.details as line (line)}
                      <li><code class="font-mono">{line}</code></li>
                    {/each}
                  </ul>
                </details>
              </li>
            {/each}
          </ul>
        </section>
      {/each}
    </div>
  {/if}
</section>

<div class="mt-10 flex items-center justify-between">
  <h2 class="text-sm font-semibold">{m.chat_activity_ai_usage()}</h2>
  <AiDateRangePicker
    from={fromDate ?? undefined}
    to={toDate ?? undefined}
    onChange={(f, t) => {
      fromDate = f
      toDate = t
      currentPage = 1
    }}
  />
</div>

{#if isLoading}
  <p class="text-muted-foreground py-8 text-center text-xs">{m.chat_activity_loading()}</p>
{:else if loadError}
  <ErrorNotice
    class="items-center py-8 text-center text-xs"
    error={loadError}
    attempted="Loading the assistant activity (POST /api/activity)"
  />
{:else}
  {#if showOverall && spendSeries}
    <ActivitySpendChart
      buckets={spendSeries.buckets}
      unit={spendSeries.unit}
      totalGroups={spendSeries.totalGroups}
    />
  {/if}

  <Card.Root class="mt-4 border border-border bg-card shadow-none ring-0">
    <Card.Header>
      <Card.Title class="text-sm">{m.chat_activity_calls()}</Card.Title>
      <Card.Description class="text-muted-foreground text-xs">
        {m.chat_activity_calls_line()}
        {#if sort}
          <span data-testid="activity-calls-sort-scope"
            >{m.chat_activity_sorted({ count: filteredCalls.length })}</span
          >
        {/if}
      </Card.Description>
    </Card.Header>
    <Card.Content class="overflow-x-auto px-0">
      <table class="w-full text-left text-xs">
        <thead class="bg-muted/50 border-b border-border">
          <tr>
            <SortableHead label={m.chat_activity_col_when()} sortKey="when" {sort} class="p-2" onsort={sortBy} />
            <SortableHead label={m.chat_activity_col_provider()} sortKey="provider" {sort} class="p-2" onsort={sortBy} />
            <SortableHead
              label={m.chat_activity_col_operation()}
              sortKey="operation"
              {sort}
              class="p-2"
              onsort={sortBy}
            />
            <SortableHead label={m.chat_activity_col_duration()} sortKey="duration" {sort} class="p-2" onsort={sortBy} />
            <SortableHead label={m.chat_activity_col_credits()} sortKey="credits" {sort} class="p-2" onsort={sortBy} />
          </tr>
        </thead>
        <tbody>
          {#each pagedGroups as group (group.key)}
            {@const prov = groupProviderLabel(group.calls)}
            {@const groupLabel = group.firstOp.replace(/\.(success|error)\(.*\)$/, '')}
            {@const context = group.calls.find((c) => c.context)?.context}
            {@const dur = totalDurationMs(group.calls)}
            {@const isExpanded = !!expandedGroups[group.key]}
            {@const hasMultipleCalls = group.calls.length > 1}

            <tr
              class="border-b border-border/60 {hasMultipleCalls
                ? 'cursor-pointer hover:bg-muted/50'
                : ''}"
              onclick={() => hasMultipleCalls && toggleGroup(group.key)}
            >
              <td class="p-2 whitespace-nowrap">
                {#if hasMultipleCalls}
                  <span class="inline-block w-4 text-muted-foreground text-xs"
                    >{isExpanded ? '▼' : '▶'}</span
                  >
                {/if}
                {formatDate(group.calls[0].createdAt)}
              </td>
              <td class="p-2">
                <span class="inline-flex items-center gap-1">
                  {#if prov.isPaid}
                    <span class="text-destructive">●</span>
                  {:else}
                    <span class="text-green-600 dark:text-success">●</span>
                  {/if}
                  {prov.label}
                </span>
              </td>
              <td class="p-2">
                <span class="font-mono text-xs truncate max-w-[250px] block">{groupLabel}</span>
                {#if context}
                  <span class="text-xs text-muted-foreground truncate max-w-[250px] block"
                    >{context}</span
                  >
                {/if}
                {#if hasMultipleCalls}
                  <span class="text-xs text-muted-foreground">{m.chat_activity_group_calls({ count: group.calls.length })}</span>
                {/if}
              </td>
              <td class="p-2 font-mono text-xs text-muted-nowrap">{formatDuration(dur)}</td>
              <td class="p-2 font-mono text-xs tabular-nums"
                >{formatActivityCredits(group.groupTotalUsd)}</td
              >
            </tr>

            {#if isExpanded && hasMultipleCalls}
              {#each group.calls as call (call.id)}
                {@const callProv = groupProviderLabel([call])}
                <tr class="border-b border-border/30 bg-muted/20">
                  <td class="p-2 pl-8 whitespace-nowrap text-muted-foreground"
                    >{formatDate(call.createdAt)}</td
                  >
                  <td class="p-2 text-muted-foreground">
                    <span class="inline-flex items-center gap-1">
                      {#if callProv.isPaid}
                        <span class="text-destructive">●</span>
                      {:else}
                        <span class="text-green-600 dark:text-success">●</span>
                      {/if}
                      {callProv.label}
                    </span>
                  </td>
                  <td class="p-2">
                    <span
                      class="font-mono text-xs truncate max-w-[250px] block text-muted-foreground"
                      >{call.operation}</span
                    >
                    {#if call.context}
                      <span class="text-xs text-muted-foreground truncate max-w-[250px] block"
                        >{call.context}</span
                      >
                    {/if}
                  </td>
                  <td class="p-2 font-mono text-xs text-muted-nowrap"
                    >{formatDuration(call.durationMs)}</td
                  >
                  <td class="p-2 font-mono text-xs tabular-nums"
                    >{formatActivityCredits(call.totalCostUsd)}</td
                  >
                </tr>
              {/each}
            {/if}
          {:else}
            <tr>
              <td class="text-muted-foreground p-4 text-xs" colspan="5">{m.chat_activity_none()}</td>
            </tr>
          {/each}
        </tbody>
        <tfoot class="border-t-2 border-border bg-muted/30">
          <tr>
            <td class="p-2 text-right text-xs font-medium" colspan="4">{m.chat_activity_page_total()}</td>
            <td class="p-2 font-mono text-xs tabular-nums">{pageTotalCredits}</td>
          </tr>
        </tfoot>
      </table>
    </Card.Content>
  </Card.Root>

  {#if totalPages > 1}
    <div class="mt-4 flex items-center justify-center gap-3">
      {#if currentPage > 1}
        <button
          onclick={() => {
            currentPage = currentPage - 1
          }}
        >
          <Button variant="outline" size="xs">{m.chat_activity_previous()}</Button>
        </button>
      {/if}
      <span class="text-muted-foreground text-xs">
        {sort
          ? m.chat_activity_page_calls({ page: currentPage, pages: totalPages, count: grouped.length })
          : m.chat_activity_page_groups({ page: currentPage, pages: totalPages, count: grouped.length })}
      </span>
      {#if currentPage < totalPages}
        <button
          onclick={() => {
            currentPage = currentPage + 1
          }}
        >
          <Button variant="outline" size="xs">{m.chat_activity_next()}</Button>
        </button>
      {/if}
    </div>
  {/if}
{/if}
