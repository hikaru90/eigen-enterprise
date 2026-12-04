<script lang="ts">
  import type { BrainGraphMap, BrainGraphMapNode } from '$lib/server/brain/overview'
  import { onMount } from 'svelte'
  import { entityKindColor, entityKindLabel, hasOwnKindColor, moduleLabel } from '$lib/memory/brain-overview'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * The company graph as a force layout (owner, 2026-12-04; modelled on eigen's /graph): the most
   * mentioned entities, sized by mentions and coloured by kind; dark lines are observed activity,
   * light lines being mentioned together. Drag to pan, scroll to zoom, hover for the name. Laid out
   * once on mount (d3-force), no reactive control flow.
   */
  let { map, moduleNames }: { map: BrainGraphMap; moduleNames: Record<string, string | null> } = $props()

  let svg = $state<SVGSVGElement>()
  let hovered = $state<{ node: BrainGraphMapNode; x: number; y: number } | null>(null)
  const kinds = $derived([...new Set(map.nodes.map((n) => n.kind))].sort())
  /** Kinds with their own colour get a legend entry each; the grey rest share one. */
  const legend = $derived([
    ...kinds.filter(hasOwnKindColor).map((k) => ({ key: k, color: entityKindColor(k), label: entityKindLabel(k) })),
    ...(kinds.some((k) => !hasOwnKindColor(k))
      ? [{ key: 'other', color: entityKindColor(''), label: kinds.filter((k) => !hasOwnKindColor(k)).map(entityKindLabel).join(', ') }]
      : []),
  ])

  onMount(() => {
    let stop = () => {}
    void (async () => {
      const d3 = await import('d3')
      const el = svg
      if (!el) return
      const width = el.clientWidth || 800
      const height = el.clientHeight || 520
      type SimNode = BrainGraphMapNode & d3.SimulationNodeDatum
      type SimLink = d3.SimulationLinkDatum<SimNode> & { weight: number; verb: string | null }
      const nodes: SimNode[] = map.nodes.map((n) => ({ ...n }))
      const byId = new Map(nodes.map((n) => [n.id, n]))
      const links: SimLink[] = map.links
        .filter((l) => byId.has(l.source) && byId.has(l.target))
        .map((l) => ({ source: l.source, target: l.target, weight: l.weight, verb: l.verb }))
      const maxMentions = Math.max(1, ...nodes.map((n) => n.mentions))
      const radius = (n: SimNode) => 4 + 14 * Math.sqrt(n.mentions / maxMentions)

      const root = d3.select(el)
      root.selectAll('*').remove()
      const stage = root.append('g')
      const link = stage
        .append('g')
        .selectAll('line')
        .data(links)
        .join('line')
        .attr('stroke', (l) => (l.verb ? 'var(--foreground)' : 'var(--muted-foreground)'))
        .attr('stroke-opacity', (l) => (l.verb ? 0.55 : 0.18))
        .attr('stroke-width', (l) => Math.min(4, 0.6 + Math.log2(1 + l.weight)))
      const node = stage
        .append('g')
        .selectAll('circle')
        .data(nodes)
        .join('circle')
        .attr('r', radius)
        .attr('fill', (n) => entityKindColor(n.kind))
        .attr('stroke', 'var(--background)')
        .attr('stroke-width', 1.5)
        .style('cursor', 'pointer')
        .on('mouseenter', (event: MouseEvent, n) => {
          const box = el.getBoundingClientRect()
          hovered = { node: n, x: event.clientX - box.left, y: event.clientY - box.top }
        })
        .on('mouseleave', () => (hovered = null))
      const label = stage
        .append('g')
        .selectAll('text')
        .data(nodes.filter((n) => n.mentions >= maxMentions * 0.25 || nodes.length <= 40))
        .join('text')
        .text((n) => n.label)
        .attr('font-size', 11)
        .attr('fill', 'var(--foreground)')
        .attr('paint-order', 'stroke')
        .attr('stroke', 'var(--background)')
        .attr('stroke-width', 3)
        .attr('pointer-events', 'none')

      const sim = d3
        .forceSimulation(nodes)
        .force('link', d3.forceLink<SimNode, SimLink>(links).id((n) => n.id).distance(60).strength((l) => (l.verb ? 0.5 : 0.12)))
        .force('charge', d3.forceManyBody().strength(-160))
        .force('x', d3.forceX(width / 2).strength(0.05))
        .force('y', d3.forceY(height / 2).strength(0.07))
        .force('collide', d3.forceCollide<SimNode>().radius((n) => radius(n) + 2))
        .on('tick', () => {
          link
            .attr('x1', (l) => (l.source as SimNode).x!)
            .attr('y1', (l) => (l.source as SimNode).y!)
            .attr('x2', (l) => (l.target as SimNode).x!)
            .attr('y2', (l) => (l.target as SimNode).y!)
          node.attr('cx', (n) => n.x!).attr('cy', (n) => n.y!)
          label.attr('x', (n) => n.x! + radius(n) + 3).attr('y', (n) => n.y! + 4)
        })
      root.call(
        d3
          .zoom<SVGSVGElement, unknown>()
          .scaleExtent([0.2, 6])
          .on('zoom', (event: d3.D3ZoomEvent<SVGSVGElement, unknown>) => {
            stage.attr('transform', event.transform.toString())
            hovered = null
          }),
      )
      stop = () => sim.stop()
    })()
    return () => stop()
  })
</script>

<div class="relative overflow-hidden rounded-lg border border-border bg-card" data-testid="brain-graph-map">
  {#if map.nodes.length === 0}
    <p class="p-6 text-sm text-muted-foreground">{m.brain_overview_empty()}</p>
  {:else}
    <svg bind:this={svg} class="block h-[520px] w-full touch-none" role="img" aria-label={m.brain_overview_graph_map()}></svg>
    {#if hovered}
      <div
        class="pointer-events-none absolute z-10 max-w-64 rounded-md border border-border bg-popover px-2.5 py-1.5 text-xs shadow-sm"
        style="left: {Math.min(hovered.x + 12, 9999)}px; top: {hovered.y + 12}px"
      >
        <p class="font-medium text-foreground">{hovered.node.label}</p>
        <p class="text-muted-foreground">{entityKindLabel(hovered.node.kind)}</p>
        <p class="text-muted-foreground">
          {m.brain_overview_mentioned({ count: hovered.node.mentions, modules: hovered.node.modules.map((id) => moduleLabel(id, moduleNames)).join(', ') })}
        </p>
      </div>
    {/if}
    <ul class="flex flex-wrap gap-x-4 gap-y-1 border-t border-border px-4 py-2 text-xs text-muted-foreground">
      {#each legend as entry (entry.key)}
        <li class="inline-flex items-center gap-1.5">
          <span class="size-2 rounded-full" style="background: {entry.color}" aria-hidden="true"></span>
          {entry.label}
        </li>
      {/each}
    </ul>
  {/if}
</div>
