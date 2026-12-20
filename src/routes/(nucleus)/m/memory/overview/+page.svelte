<script lang="ts">
  import type { PageData } from './$types'
  import { resolve } from '$app/paths'
  import { entityKindColor, entityKindLabel, moduleColor, moduleLabel, percent, sourceKindLabel } from '$lib/memory/brain-overview'
  import { m } from '$lib/paraglide/messages.js'
  import { docTitle } from '$lib/shell/title'
  import EmbeddingMap from './embedding-map.svelte'
  import GraphMap from './graph-map.svelte'

  /**
   * Company brain › Overview (owner, 2026-12-04): per module, how much is in embeddings, in the
   * graph and in the wiki — as counts and as a share of what the module reported — then the graph
   * map and the embedding map (streamed: they take a few seconds to lay out).
   */
  let { data }: { data: PageData } = $props()

  const rows = $derived(data.overview.rows.filter((r) => r.items > 0))
  const total = $derived({
    items: rows.reduce((n, r) => n + r.items, 0),
    embedded: rows.reduce((n, r) => n + r.embedded, 0),
    linked: rows.reduce((n, r) => n + r.graph.linkedItems, 0),
    cited: rows.reduce((n, r) => n + r.wiki.citedItems, 0),
    failed: data.overview.rows.reduce((n, r) => n + r.graph.failed + r.wiki.failed, 0),
  })
  const entities = $derived(data.overview.entities.reduce((n, e) => n + e.count, 0))
  const pages = $derived(data.overview.wikiPages.reduce((n, p) => n + p.count, 0))
  const vectors = $derived(data.overview.wikiEmbeddings)

  const STORES = [
    { id: 'embeddings', label: () => m.brain_overview_embeddings(), hint: () => m.brain_overview_embeddings_hint() },
    { id: 'graph', label: () => m.brain_overview_graph(), hint: () => m.brain_overview_graph_hint() },
    { id: 'wiki', label: () => m.brain_overview_wiki(), hint: () => m.brain_overview_wiki_hint() },
  ] as const
  type Row = (typeof rows)[number]
  const inStore = (r: Row, store: (typeof STORES)[number]['id']) =>
    store === 'embeddings' ? r.embedded : store === 'graph' ? r.graph.linkedItems : r.wiki.citedItems

  const nf = new Intl.NumberFormat()
  const cell = 'px-3 py-2 text-right tabular-nums'
</script>

<svelte:head><title>{docTitle(m.brain_link_overview(), m.brain_title())}</title></svelte:head>

<div class="w-full min-w-0 px-4 pt-6 pb-16 sm:px-8" data-testid="brain-overview-page">
  <p class="max-w-[70ch] text-sm text-muted-foreground">{m.brain_overview_line()}</p>

  <dl class="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-5">
    {#each [
      { id: 'reported', label: m.brain_overview_reported(), value: total.items },
      { id: 'embedded', label: m.brain_overview_embeddings(), value: total.embedded },
      { id: 'entities', label: m.brain_overview_entities(), value: entities },
      { id: 'linked', label: m.brain_overview_graph(), value: total.linked },
      { id: 'pages', label: m.brain_overview_wiki_pages(), value: pages },
    ] as tile (tile.id)}
      <div class="rounded-md border border-border bg-card px-3 py-2" data-testid="overview-tile-{tile.id}">
        <dt class="text-xs text-muted-foreground">{tile.label}</dt>
        <dd class="text-xl font-semibold tabular-nums text-foreground">{nf.format(tile.value)}</dd>
      </div>
    {/each}
  </dl>

  <ul class="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground">
    <li>{m.brain_overview_page_vectors({ current: vectors.current, total: vectors.current + vectors.stale + vectors.missing })}</li>
    {#if data.dedupeWaiting > 0}
      <li>{m.brain_overview_dedupe({ count: data.dedupeWaiting })}</li>
    {/if}
    {#if total.failed > 0}
      <li>
        {m.brain_overview_failed_items({ count: total.failed })}
        <a href={resolve('/m/memory/settings')} class="ml-1 text-foreground underline underline-offset-4">{m.brain_overview_maintenance_link()}</a>
      </li>
    {/if}
  </ul>

  <section class="mt-10" aria-labelledby="coverage-heading">
    <h2 id="coverage-heading" class="text-[13px] font-medium">{m.brain_overview_coverage()}</h2>
    {#if rows.length === 0}
      <p class="mt-3 text-sm text-muted-foreground">{m.brain_overview_empty()}</p>
    {:else}
      <div class="mt-3 overflow-x-auto rounded-lg border border-border bg-card">
        <table class="w-full min-w-[720px] text-sm" data-testid="overview-coverage">
          <thead class="border-b border-border text-xs text-muted-foreground">
            <tr>
              <th class="px-3 py-2 text-left font-medium">{m.brain_overview_module()}</th>
              <th class="px-3 py-2 text-right font-medium">{m.brain_overview_reported()}</th>
              {#each STORES as store (store.id)}
                <th class="px-3 py-2 text-left font-medium" title={store.hint()}>{store.label()}</th>
              {/each}
              <th class="px-3 py-2 text-right font-medium">{m.brain_overview_entities()}</th>
              <th class="px-3 py-2 text-right font-medium">{m.brain_overview_wiki_pages()}</th>
              <th class="px-3 py-2 text-right font-medium">{m.brain_overview_waiting()}</th>
              <th class="px-3 py-2 text-right font-medium">{m.brain_overview_failed()}</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-border">
            {#each rows as r (r.sourceModule + '/' + r.sourceKind)}
              <tr data-testid="overview-row-{r.sourceModule}-{r.sourceKind}">
                <td class="px-3 py-2">
                  <span class="inline-flex items-center gap-2">
                    <span class="size-2 shrink-0 rounded-full" style="background: {moduleColor(r.sourceModule)}" aria-hidden="true"></span>
                    <span class="text-foreground">{moduleLabel(r.sourceModule, data.moduleNames)}</span>
                    <span class="text-muted-foreground">{sourceKindLabel(r.sourceKind)}</span>
                  </span>
                </td>
                <td class={cell}>{nf.format(r.items)}</td>
                {#each STORES as store (store.id)}
                  {@const n = inStore(r, store.id)}
                  <td class="px-3 py-2" title={m.brain_overview_of({ count: nf.format(n), total: nf.format(r.items) })}>
                    <div class="flex items-center gap-2">
                      <div class="h-1.5 w-20 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                        <div class="h-full rounded-full bg-foreground/70" style="width: {percent(n, r.items)}%"></div>
                      </div>
                      <span class="w-10 text-right text-xs tabular-nums text-muted-foreground">{percent(n, r.items)}%</span>
                    </div>
                  </td>
                {/each}
                <td class={cell}>{nf.format(r.graph.entities)}</td>
                <td class={cell}>{nf.format(r.wiki.pages)}</td>
                <td class={cell}>{nf.format(r.graph.pending + r.wiki.pending)}</td>
                <td class={[cell, r.graph.failed + r.wiki.failed > 0 ? 'text-destructive' : '']}>{nf.format(r.graph.failed + r.wiki.failed)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
      <p class="mt-2 text-xs text-muted-foreground">
        {STORES.map((s) => `${s.label()}: ${s.hint()}`).join(' · ')}
      </p>
    {/if}
  </section>

  {#if data.overview.entities.length > 0}
    <section class="mt-10 rounded-2xl bg-surface-tint-2 p-4 sm:p-5" aria-labelledby="kinds-heading">
      <h2 id="kinds-heading" class="text-[13px] font-medium">{m.brain_overview_entity_kinds()}</h2>
      <ul class="mt-3 flex flex-wrap gap-2">
        {#each data.overview.entities as e (e.kind)}
          <li class="inline-flex items-center gap-2 rounded-md border border-border bg-card px-2.5 py-1 text-sm">
            <span class="size-2 rounded-full" style="background: {entityKindColor(e.kind)}" aria-hidden="true"></span>
            {entityKindLabel(e.kind)}
            <span class="tabular-nums text-muted-foreground">{nf.format(e.count)}</span>
          </li>
        {/each}
      </ul>
    </section>
  {/if}

  <!-- One tinted cluster for both maps (wish 860b5c9d), side by side on wide screens (wish e2fed409). -->
  <div class="mt-10 grid gap-8 rounded-2xl bg-surface-tint-1 p-4 sm:p-5 @7xl:grid-cols-2">
  <section class="min-w-0" aria-labelledby="graph-map-heading">
    <h2 id="graph-map-heading" class="text-[13px] font-medium">{m.brain_overview_graph_map()}</h2>
    {#await data.graphMap}
      <p class="mt-3 text-sm text-muted-foreground">{m.brain_overview_loading()}</p>
    {:then graph}
      <p class="mt-1 max-w-[70ch] text-sm text-muted-foreground">
        {m.brain_overview_graph_map_line({ shown: graph.nodes.length, total: graph.totalEntities })}
      </p>
      <div class="mt-3"><GraphMap map={graph} moduleNames={data.moduleNames} /></div>
    {:catch err}
      <p class="mt-3 text-sm text-destructive">{m.brain_overview_map_failed({ message: err instanceof Error ? err.message : String(err) })}</p>
    {/await}
  </section>

  <section class="min-w-0" aria-labelledby="embedding-map-heading">
    <h2 id="embedding-map-heading" class="text-[13px] font-medium">{m.brain_overview_embedding_map()}</h2>
    {#await data.embeddingMap}
      <p class="mt-3 text-sm text-muted-foreground">{m.brain_overview_loading()}</p>
    {:then emb}
      <p class="mt-1 max-w-[70ch] text-sm text-muted-foreground">
        {m.brain_overview_embedding_map_line({ content: emb.totals.content, wiki: emb.totals.wiki, entity: emb.totals.entity })}
      </p>
      <div class="mt-3"><EmbeddingMap map={emb} moduleNames={data.moduleNames} /></div>
    {:catch err}
      <p class="mt-3 text-sm text-destructive">{m.brain_overview_map_failed({ message: err instanceof Error ? err.message : String(err) })}</p>
    {/await}
  </section>
  </div>
</div>
