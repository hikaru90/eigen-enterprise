<script lang="ts">
  import { Heading } from '$lib/components/ui/typography'
  import { onMount } from 'svelte'
  import { KeptRead } from '$lib/dashboard/kept-read.svelte'
  import { Skeleton } from '$lib/components/ui/skeleton'
  import { Button } from '$lib/components/ui/button'
  import { clusterSketchLayout } from '$lib/memory/brain-patterns/cluster-sketch'
  import type { BrainPatternsView } from '$lib/memory/brain-patterns/view'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * Brain patterns (wishes 2026-12-03 stream M, ported from eigenMesh Patterns): what the brain
   * noticed across the person's recent thoughts — the insight, then each pattern with its slice
   * of the knowledge graph drawn as a small sketch (the graph's own entities and relations,
   * nothing invented). A client of memory.patterns through /api/memory/patterns, read after mount
   * (the day's one judge call never holds up a page load); with the tab's kept read (`kept`) a
   * revisit shows the last patterns at once. Reusable: brain page, dashboard.
   *
   * Neutral grounds (owner 2026-12-21: the baby-blue ground "looks really terrible"); the one
   * accent is the sketch's first node. `flat` (the dashboard): no box of its own inside the tile —
   * a subheading, the insight, and each pattern on the tile's raised item card.
   */
  let {
    endpoint = '/api/memory/patterns',
    initial = null,
    limit = 5,
    kept = null,
    flat = false,
  }: {
    endpoint?: string
    initial?: BrainPatternsView | null
    limit?: number
    /** The tab's kept read (lib/dashboard/dashboard-reads.svelte.ts): a revisit shows the last patterns at once. */
    kept?: KeptRead<BrainPatternsView> | null
    flat?: boolean
  } = $props()

  type Phase = { kind: 'loading' } | { kind: 'view'; view: BrainPatternsView } | { kind: 'error'; message: string }
  // svelte-ignore state_referenced_locally
  const read = kept ?? new KeptRead<BrainPatternsView>(endpoint, undefined, initial)
  const phase = $derived<Phase>(
    read.error
      ? { kind: 'error', message: read.error.said ?? m.brain_patterns_error() }
      : read.value
        ? { kind: 'view', view: read.value }
        : { kind: 'loading' },
  )

  // The day's patterns are still to be written: their room is held from the start and kept, so nothing below moves.
  // svelte-ignore state_referenced_locally
  const held = flat && read.value === null

  const load = (): Promise<void> => read.refresh()

  onMount(() => {
    if (!initial) void read.ensure()
  })
</script>

<section
  class={flat ? `flex min-w-0 flex-col gap-3 ${held ? 'min-h-[25.5rem] @xl:min-h-49' : ''}` : 'space-y-3 rounded-2xl border border-border bg-card p-4 sm:p-5'}
  aria-labelledby="brain-patterns-title"
  data-flat={flat ? '' : undefined}
  data-testid="brain-patterns"
>
  <svelte:element this={flat ? 'h3' : 'h2'} id="brain-patterns-title" class="text-sm font-medium text-foreground">{m.brain_patterns_title()}</svelte:element>
  {#if phase.kind === 'loading'}
    <p class="text-sm text-muted-foreground" data-testid="brain-patterns-loading">{m.brain_patterns_loading()}</p>
    {#if flat}
      <div class="grid flex-1 gap-2 @xl:grid-cols-2" aria-hidden="true">
        <Skeleton class="rounded-2xl bg-(--tiles-raised)" />
        <Skeleton class="rounded-2xl bg-(--tiles-raised)" />
      </div>
    {/if}
  {:else if phase.kind === 'error'}
    <p class="text-sm text-destructive" role="alert" data-testid="brain-patterns-error">{phase.message}</p>
    <Button
      variant="link"
      class="h-auto px-0 text-sm text-foreground underline"
      onclick={() => void load()}>{m.lightning_try_again()}</Button
    >
  {:else if phase.view.status === 'empty'}
    <p class="text-sm text-muted-foreground" data-testid="brain-patterns-empty">{m.brain_patterns_empty({ days: phase.view.windowDays })}</p>
  {:else}
    {@const view = phase.view}
    <p class="{flat ? 'type-body' : 'type-section'} text-foreground" data-testid="brain-patterns-insight">{view.insight}</p>
    {#if view.patterns.length === 0}
      <p class="text-sm text-muted-foreground">{m.brain_patterns_none()}</p>
    {:else}
      <ul class={flat ? 'grid gap-2 @xl:grid-cols-2' : 'grid gap-3 sm:grid-cols-2 @7xl:grid-cols-3'}>
        {#each view.patterns.slice(0, limit) as pattern (pattern.title)}
          {@const sketch = clusterSketchLayout(pattern.graph)}
          <li class="flex gap-3 rounded-2xl p-4 {flat ? 'bg-(--tiles-raised) @xl:last:odd:col-span-2' : 'bg-muted/60'}" data-testid="brain-pattern">
            {#if sketch.nodes.length > 0}
              <svg
                class="size-14 shrink-0 text-foreground"
                viewBox="{-sketch.bounds.width / 2} {-sketch.bounds.height / 2} {sketch.bounds.width} {sketch.bounds.height}"
                role="img"
                aria-label={m.brain_patterns_graph_label({ labels: sketch.nodes.map((n) => n.label).join(', ') })}
                data-testid="brain-pattern-sketch"
              >
                {#each sketch.links as link, i (i)}
                  <line
                    x1={sketch.nodes[link.a].x}
                    y1={sketch.nodes[link.a].y}
                    x2={sketch.nodes[link.b].x}
                    y2={sketch.nodes[link.b].y}
                    stroke="currentColor"
                    stroke-opacity="0.35"
                    stroke-width="0.6"
                  />
                {/each}
                {#each sketch.nodes as node, i (node.id)}
                  <rect
                    x={node.x - node.size / 2}
                    y={node.y - node.size / 2}
                    width={node.size}
                    height={node.size}
                    rx={node.corner}
                    fill={i === 0 ? 'var(--mark-memory)' : 'currentColor'}
                  ><title>{node.label}</title></rect>
                {/each}
              </svg>
            {/if}
            <div class="min-w-0">
              <Heading level={3} class="text-foreground">{pattern.title}</Heading>
              <p class="mt-1 text-sm text-muted-foreground">{pattern.distillation}</p>
              <p class="mt-1 text-xs text-muted-foreground tabular-nums">{m.brain_patterns_thoughts({ count: pattern.thoughtIds.length })}</p>
            </div>
          </li>
        {/each}
      </ul>
    {/if}
  {/if}
</section>
