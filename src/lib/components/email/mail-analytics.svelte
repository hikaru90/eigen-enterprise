<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- filter links are relative query strings on this page */
  import { Button } from '$lib/components/ui/button'
  import { m } from '$lib/paraglide/messages.js'
  import {
    ANALYTICS_METRICS,
    ANALYTICS_PERIODS,
    percentOf,
    type AnalyticsMetric,
    type EmailTimeSeries,
    type ReputationMetrics,
  } from '../../core-modules/email/platform/analytics/series'

  /**
   * One kind of mail's numbers (Owlery's dashboard): six totals over the period — each a button that puts its
   * daily counts in the chart below (one series at a time, so the chart needs no legend and no palette) —, the
   * bounce and complaint rates, and the totals per sender. The period and the sender are query parameters
   * (plain links and a GET form: the page reloads its data, no client fetching).
   */
  let {
    series,
    reputation,
    senders,
    days,
    sender,
    testid = 'mail-analytics',
  }: {
    series: EmailTimeSeries
    reputation: ReputationMetrics
    senders: ({ sender: string } & Record<AnalyticsMetric, number>)[]
    days: number
    sender: string
    testid?: string
  } = $props()

  const LABEL: Record<AnalyticsMetric, () => string> = {
    sent: m.email_analytics_sent,
    delivered: m.email_analytics_delivered,
    opened: m.email_analytics_opened,
    clicked: m.email_analytics_clicked,
    bounced: m.email_analytics_bounced,
    complained: m.email_analytics_complained,
  }

  let metric = $state<AnalyticsMetric>('sent')
  let hover = $state<number | null>(null)

  const W = 720
  const H = 180
  const PAD_TOP = 8
  const PAD_BOTTOM = 22
  const points = $derived(series.result)
  const max = $derived(Math.max(1, ...points.map((p) => p[metric])))
  /** A round axis top: 1, 2 or 5 times a power of ten. */
  const top = $derived.by(() => {
    const mag = 10 ** Math.floor(Math.log10(max))
    return [1, 2, 5, 10].map((f) => f * mag).find((v) => v >= max) ?? max
  })
  const slot = $derived(W / Math.max(1, points.length))
  const barW = $derived(Math.max(1, slot - 2))
  const y = (v: number) => PAD_TOP + (H - PAD_TOP - PAD_BOTTOM) * (1 - v / top)
  const fmt = (n: number) => n.toLocaleString()
  const pct = (n: number) => `${n.toFixed(n > 0 && n < 1 ? 2 : 1)}%`
  const dayLabel = (iso: string) =>
    new Date(`${iso}T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })
  const rate = (k: AnalyticsMetric) =>
    k === 'delivered' || k === 'bounced'
      ? percentOf(series.totalCounts[k], series.totalCounts.sent)
      : k === 'opened' || k === 'clicked' || k === 'complained'
        ? percentOf(series.totalCounts[k], series.totalCounts.delivered)
        : null
  const query = (d: number) => `?days=${d}${sender ? `&sender=${encodeURIComponent(sender)}` : ''}`

  function onMove(e: PointerEvent) {
    const svg = e.currentTarget as SVGSVGElement
    const box = svg.getBoundingClientRect()
    const x = ((e.clientX - box.left) / box.width) * W
    hover = Math.min(points.length - 1, Math.max(0, Math.floor(x / slot)))
  }
</script>

<section class="mt-6" data-testid={testid} aria-label={m.email_analytics_title()}>
  <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
    <nav class="inline-flex gap-0.5 rounded-full bg-muted p-0.5" aria-label={m.email_analytics_period()}>
      {#each ANALYTICS_PERIODS as d (d)}
        <a
          href={query(d)}
          class="rounded-full px-2.5 py-1 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring {d === days
            ? 'surface-light font-medium'
            : 'text-muted-foreground hover:text-foreground'}"
          aria-current={d === days ? 'page' : undefined}
          data-testid={`${testid}-days-${d}`}>{m.email_analytics_days({ days: d })}</a
        >
      {/each}
    </nav>
    <form method="GET" class="flex items-center gap-2">
      <input type="hidden" name="days" value={days} />
      <label class="sr-only" for={`${testid}-sender`}>{m.email_analytics_sender()}</label>
      <select
        id={`${testid}-sender`}
        name="sender"
        class="h-8 rounded-md border border-input bg-background px-2 text-sm"
        onchange={(e) => (e.currentTarget as HTMLSelectElement).form?.requestSubmit()}
      >
        <option value="" selected={!sender}>{m.email_analytics_all_senders()}</option>
        {#each senders as s (s.sender)}
          <option value={s.sender} selected={s.sender === sender}>{s.sender}</option>
        {/each}
        {#if sender && !senders.some((s) => s.sender === sender)}
          <option value={sender} selected>{sender}</option>
        {/if}
      </select>
      <noscript><Button variant="link" type="submit" class="h-auto px-0 text-sm underline">{m.email_search()}</Button></noscript>
    </form>
  </div>

  <div class="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
    {#each ANALYTICS_METRICS as k (k)}
      {@const r = rate(k)}
      <button
        type="button"
        class="rounded-lg border px-3 py-2.5 text-left transition-colors {metric === k
          ? 'surface-light border-transparent'
          : 'border-border hover:bg-muted/40'}"
        aria-pressed={metric === k}
        onclick={() => (metric = k)}
        data-testid={`${testid}-total-${k}`}
      >
        <span class="block text-xs text-muted-foreground">{LABEL[k]()}</span>
        <span class="mt-0.5 block text-xl tabular-nums">{fmt(series.totalCounts[k])}</span>
        {#if r !== null}<span class="block text-xs text-muted-foreground tabular-nums">{pct(r)}</span>{/if}
      </button>
    {/each}
  </div>

  <figure class="mt-4 rounded-lg border border-border px-3 pt-3 pb-1">
    <figcaption class="flex items-baseline justify-between gap-2 text-xs text-muted-foreground">
      <span>{m.email_analytics_per_day({ metric: LABEL[metric]() })}</span>
      <span class="tabular-nums" aria-live="polite">
        {#if hover !== null && points[hover]}{dayLabel(points[hover].date)}: {fmt(points[hover][metric])}{/if}
      </span>
    </figcaption>
    <svg
      viewBox="0 0 {W} {H}"
      class="mt-1 block h-44 w-full touch-none"
      preserveAspectRatio="none"
      role="img"
      aria-label={m.email_analytics_chart_label({ metric: LABEL[metric](), days })}
      onpointermove={onMove}
      onpointerleave={() => (hover = null)}
      data-testid={`${testid}-chart`}
    >
      {#each [0, 0.5, 1] as f (f)}
        <line x1="0" x2={W} y1={y(top * f)} y2={y(top * f)} class="stroke-border" stroke-width="1" vector-effect="non-scaling-stroke" />
      {/each}
      {#each points as p, i (p.date)}
        {@const v = p[metric]}
        {#if hover === i}
          <rect x={i * slot} y={PAD_TOP} width={slot} height={H - PAD_TOP - PAD_BOTTOM} class="fill-muted" />
        {/if}
        {#if v > 0}
          <rect
            x={i * slot + 1}
            y={y(v)}
            width={barW}
            height={Math.max(1, H - PAD_BOTTOM - y(v))}
            rx={Math.min(2, barW / 2)}
            class="fill-foreground/70"
          />
        {/if}
      {/each}
    </svg>
    <div class="flex justify-between pb-1 text-xs text-muted-foreground tabular-nums">
      <span>{points[0] ? dayLabel(points[0].date) : ''}</span>
      <span>{m.email_analytics_axis_top({ n: fmt(top) })}</span>
      <span>{points.length > 0 ? dayLabel(points[points.length - 1]!.date) : ''}</span>
    </div>
  </figure>

  <dl class="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4" data-testid={`${testid}-reputation`}>
    <div>
      <dt class="text-xs text-muted-foreground">{m.email_reputation_bounce_rate()}</dt>
      <dd class="mt-0.5 text-lg tabular-nums">{pct(reputation.bounceRate)}</dd>
      <dd class="text-xs text-muted-foreground">{m.email_analytics_hard_bounced({ n: fmt(reputation.hardBounced) })}</dd>
    </div>
    <div>
      <dt class="text-xs text-muted-foreground">{m.email_reputation_complaint_rate()}</dt>
      <dd class="mt-0.5 text-lg tabular-nums">{pct(reputation.complaintRate)}</dd>
      <dd class="text-xs text-muted-foreground">{m.email_analytics_complaints({ n: fmt(reputation.complained) })}</dd>
    </div>
    <div class="col-span-2 self-end text-xs text-muted-foreground">
      {m.email_analytics_rates_hint({ n: fmt(reputation.delivered) })}
    </div>
  </dl>

  <details class="mt-6">
    <summary class="cursor-pointer text-sm font-medium">{m.email_analytics_by_sender()}</summary>
    {#if senders.length === 0}
      <p class="mt-2 text-sm text-muted-foreground">{m.email_analytics_no_mail()}</p>
    {:else}
      <div class="mt-2 overflow-x-auto rounded-lg border border-border">
        <table class="w-full text-sm" data-testid={`${testid}-senders`}>
          <thead class="text-left text-xs text-muted-foreground">
            <tr>
              <th class="px-3 py-2 font-normal">{m.email_analytics_sender()}</th>
              {#each ANALYTICS_METRICS as k (k)}<th class="px-3 py-2 text-right font-normal">{LABEL[k]()}</th>{/each}
            </tr>
          </thead>
          <tbody class="divide-y divide-border">
            {#each senders as s (s.sender)}
              <tr>
                <td class="max-w-64 truncate px-3 py-2"><a class="underline-offset-4 hover:underline" href={`?days=${days}&sender=${encodeURIComponent(s.sender)}`}>{s.sender}</a></td>
                {#each ANALYTICS_METRICS as k (k)}<td class="px-3 py-2 text-right tabular-nums">{fmt(s[k])}</td>{/each}
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  </details>

  <details class="mt-3">
    <summary class="cursor-pointer text-sm font-medium">{m.email_analytics_table()}</summary>
    <div class="mt-2 max-h-80 overflow-auto rounded-lg border border-border">
      <table class="w-full text-sm" data-testid={`${testid}-table`}>
        <thead class="sticky top-0 bg-background text-left text-xs text-muted-foreground">
          <tr>
            <th class="px-3 py-2 font-normal">{m.email_analytics_day()}</th>
            {#each ANALYTICS_METRICS as k (k)}<th class="px-3 py-2 text-right font-normal">{LABEL[k]()}</th>{/each}
          </tr>
        </thead>
        <tbody class="divide-y divide-border">
          {#each [...points].reverse() as p (p.date)}
            <tr>
              <td class="px-3 py-1.5 tabular-nums">{dayLabel(p.date)}</td>
              {#each ANALYTICS_METRICS as k (k)}<td class="px-3 py-1.5 text-right tabular-nums">{fmt(p[k])}</td>{/each}
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  </details>
</section>
