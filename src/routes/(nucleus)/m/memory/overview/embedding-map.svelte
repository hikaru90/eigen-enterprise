<script lang="ts">
  import { onMount } from 'svelte'
  import { goto } from '$app/navigation'
  import { ENTITY_COLOR, entityKindLabel, moduleColor, moduleLabel, sourceKindLabel, WIKI_COLOR } from '$lib/memory/brain-overview'
  import { resolveAppPath } from '$lib/navigation/resolve-app-path'
  import { m } from '$lib/paraglide/messages.js'
  import type { BrainEmbeddingMap, BrainEmbeddingPoint } from '$lib/server/brain/overview'

  /**
   * The company brain by meaning (owner, 2026-12-04; modelled on eigen's embedding map, flat): every
   * point is one vector laid out in 2D by UMAP on the server — items coloured by their module, wiki
   * pages as dark squares, entities as grey rings. Near means similar. A legend entry hides or shows
   * its points; clicking an item opens it where it lives. Scroll to zoom, drag to pan.
   */
  let { map, moduleNames }: { map: BrainEmbeddingMap; moduleNames: Record<string, string | null> } = $props()

  type Group = { key: string; label: string; color: string; shape: 'dot' | 'square' | 'ring'; count: number }
  const groups = $derived.by<Group[]>(() => {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a local tally inside $derived, never mutated after it returns
    const out = new Map<string, Group>()
    for (const p of map.points) {
      const key = p.layer === 'content' ? p.module : p.layer
      const g = out.get(key)
      if (g) g.count += 1
      else
        out.set(key, {
          key,
          label: p.layer === 'content' ? moduleLabel(p.module, moduleNames) : p.layer === 'wiki' ? m.brain_overview_layer_wiki() : m.brain_overview_layer_entity(),
          color: p.layer === 'content' ? moduleColor(p.module) : p.layer === 'wiki' ? WIKI_COLOR : ENTITY_COLOR,
          shape: p.layer === 'content' ? 'dot' : p.layer === 'wiki' ? 'square' : 'ring',
          count: 1,
        })
    }
    return [...out.values()]
  })
  let hidden = $state<Record<string, boolean>>({})
  let hovered = $state<{ point: BrainEmbeddingPoint; x: number; y: number } | null>(null)
  let transform = $state({ k: 1, x: 0, y: 0 })
  let svg = $state<SVGSVGElement>()

  const W = 1000
  const H = 600
  const PAD = 30
  const atX = (v: number) => PAD + ((v + 1) / 2) * (W - 2 * PAD)
  const atY = (v: number) => PAD + ((v + 1) / 2) * (H - 2 * PAD)
  const groupOf = (p: BrainEmbeddingPoint) => (p.layer === 'content' ? p.module : p.layer)
  const colorOf = (p: BrainEmbeddingPoint) => groups.find((g) => g.key === groupOf(p))?.color ?? ENTITY_COLOR

  function describe(p: BrainEmbeddingPoint): string {
    if (p.layer === 'content') return `${moduleLabel(p.module, moduleNames)} · ${sourceKindLabel(p.kind)}`
    if (p.layer === 'wiki') return m.brain_overview_layer_wiki()
    return entityKindLabel(p.kind)
  }

  function hover(event: MouseEvent, point: BrainEmbeddingPoint) {
    if (!svg) return
    const box = svg.getBoundingClientRect()
    hovered = { point, x: event.clientX - box.left, y: event.clientY - box.top }
  }

  function open(point: BrainEmbeddingPoint) {
    // Item links are app paths the reporting module gave (brain_item.ref).
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- resolveAppPath() is resolve() for a path held in data
    if (point.href?.startsWith('/')) void goto(resolveAppPath(point.href))
  }

  onMount(() => {
    void (async () => {
      const d3 = await import('d3')
      if (!svg) return
      d3.select(svg).call(
        d3
          .zoom<SVGSVGElement, unknown>()
          .scaleExtent([0.5, 12])
          .on('zoom', (event: d3.D3ZoomEvent<SVGSVGElement, unknown>) => {
            transform = { k: event.transform.k, x: event.transform.x, y: event.transform.y }
            hovered = null
          }),
      )
    })()
  })
</script>

<div class="relative overflow-hidden rounded-lg border border-border bg-card" data-testid="brain-embedding-map">
  {#if map.points.length === 0}
    <p class="p-6 text-sm text-muted-foreground">{m.brain_overview_empty()}</p>
  {:else}
    <svg bind:this={svg} viewBox="0 0 {W} {H}" preserveAspectRatio="xMidYMid meet" class="block h-[520px] w-full touch-none" role="img" aria-label={m.brain_overview_embedding_map()}>
      <g transform="translate({transform.x} {transform.y}) scale({transform.k})">
          {#each map.points as p (p.layer + p.id)}
            {#if !hidden[groupOf(p)]}
              {@const x = atX(p.x)}
              {@const y = atY(p.y)}
              {@const r = 5 / Math.sqrt(transform.k)}
              {#if p.layer === 'wiki'}
                <rect
                  x={x - r}
                  y={y - r}
                  width={r * 2}
                  height={r * 2}
                  fill={WIKI_COLOR}
                  role="presentation"
                  onmouseenter={(e) => hover(e, p)}
                  onmouseleave={() => (hovered = null)}
                />
              {:else if p.layer === 'entity'}
                <circle cx={x} cy={y} {r} fill="none" stroke={ENTITY_COLOR} stroke-width={1.5 / Math.sqrt(transform.k)} role="presentation" onmouseenter={(e) => hover(e, p)} onmouseleave={() => (hovered = null)} />
              {:else}
                <circle
                  cx={x}
                  cy={y}
                  {r}
                  fill={colorOf(p)}
                  fill-opacity="0.85"
                  class="cursor-pointer"
                  role="link"
                  tabindex="-1"
                  onclick={() => open(p)}
                  onkeydown={(e) => e.key === 'Enter' && open(p)}
                  onmouseenter={(e) => hover(e, p)}
                  onmouseleave={() => (hovered = null)}
                />
              {/if}
            {/if}
          {/each}
      </g>
    </svg>
    {#if hovered}
      <div class="pointer-events-none absolute z-10 max-w-72 rounded-md border border-border bg-popover px-2.5 py-1.5 text-xs shadow-sm" style="left: {hovered.x + 12}px; top: {hovered.y + 12}px">
        <p class="font-medium break-words text-foreground">{hovered.point.label || '—'}</p>
        <p class="text-muted-foreground">{describe(hovered.point)}</p>
      </div>
    {/if}
    <ul class="flex flex-wrap gap-2 border-t border-border px-4 py-2 text-xs">
      {#each groups as g (g.key)}
        <li>
          <button
            type="button"
            class={['inline-flex items-center gap-1.5 rounded-sm px-1.5 py-0.5 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/60', hidden[g.key] ? 'text-muted-foreground line-through' : 'text-foreground']}
            aria-pressed={!hidden[g.key]}
            onclick={() => (hidden = { ...hidden, [g.key]: !hidden[g.key] })}
            data-testid="embedding-legend-{g.key}"
          >
            {#if g.shape === 'square'}
              <span class="size-2" style="background: {g.color}" aria-hidden="true"></span>
            {:else if g.shape === 'ring'}
              <span class="size-2 rounded-full border" style="border-color: {g.color}" aria-hidden="true"></span>
            {:else}
              <span class="size-2 rounded-full" style="background: {g.color}" aria-hidden="true"></span>
            {/if}
            {g.label}
            <span class="tabular-nums text-muted-foreground">{g.count}</span>
          </button>
        </li>
      {/each}
    </ul>
  {/if}
</div>
