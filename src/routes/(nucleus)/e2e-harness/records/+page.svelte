<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- the preview's own query links (?show=…) */
  import Mail from '@lucide/svelte/icons/mail'
  import Plus from '@lucide/svelte/icons/plus'
  import Trash2 from '@lucide/svelte/icons/trash-2'
  import { goto } from '$app/navigation'
  import { page } from '$app/state'
  import PageFrame from '$lib/components/page/page-frame.svelte'
  import PageHeader from '$lib/components/page/page-header.svelte'
  import {
    applyView,
    RecordLists,
    RecordPage,
    RecordsBoard,
    RecordsTable,
    RecordsToolbar,
    RecordTimeline,
    RelatedRecords,
    type AttributeSuggestion,
    type RecordAttribute,
    type RecordRow,
    type RecordValue,
    type SavedView,
    type ViewState,
  } from '$lib/components/records'
  import { docTitle } from '$lib/shell/title'
  import {
    ATTRIBUTES,
    COMPANIES,
    DEALS,
    LIST_ENTRIES,
    MEMBERS,
    PEOPLE,
    relatedOf,
    SUGGESTIONS,
    timelineOf,
    TITLE_ATTRIBUTE,
    VIEWS,
    type PreviewObject,
  } from './fixture'

  /**
   * Dev/e2e only (+page.server.ts 404s elsewhere): the records UI with made-up data, every edit kept in
   * this tab. `?show=people|companies|deals|record` picks what is shown (`&object=…&id=…` for a record),
   * `&state=loading|empty` shows those states of the table and board.
   */
  const OBJECTS: { id: PreviewObject; label: string; singular: string }[] = [
    { id: 'people', label: 'People', singular: 'Person' },
    { id: 'companies', label: 'Companies', singular: 'Company' },
    { id: 'deals', label: 'Deals', singular: 'Deal' },
  ]

  const rows = $state<Record<PreviewObject, RecordRow[]>>({
    people: structuredClone(PEOPLE),
    companies: structuredClone(COMPANIES),
    deals: structuredClone(DEALS),
  })
  const views = $state<Record<PreviewObject, SavedView[]>>(structuredClone(VIEWS))
  const activeId = $state<Record<PreviewObject, string>>({ people: VIEWS.people[0].id, companies: VIEWS.companies[0].id, deals: VIEWS.deals[0].id })
  const working = $state<Record<PreviewObject, ViewState>>({
    people: structuredClone(VIEWS.people[0]),
    companies: structuredClone(VIEWS.companies[0]),
    deals: structuredClone(VIEWS.deals[0]),
  })
  const selected = $state<Record<PreviewObject, string[]>>({ people: [], companies: [], deals: [] })
  const suggestions = $state<Record<PreviewObject, AttributeSuggestion[]>>(structuredClone(SUGGESTIONS))
  /** People load in two pages, to show "Load more". */
  let peopleShown = $state(10)
  let loadingMore = $state(false)
  const toolbars: Partial<Record<PreviewObject, RecordsToolbar>> = $state({})

  const show = $derived(page.url.searchParams.get('show') ?? 'people')
  const demoState = $derived(page.url.searchParams.get('state'))
  const isObject = (v: string | null): v is PreviewObject => v === 'people' || v === 'companies' || v === 'deals'
  const object = $derived.by((): PreviewObject => {
    const o = show === 'record' ? (page.url.searchParams.get('object') ?? 'companies') : show
    if (!isObject(o)) throw new Error(`records preview: ?show / ?object must be people, companies or deals (got ${o})`)
    return o
  })
  const recordId = $derived(page.url.searchParams.get('id') ?? 'co-kestrel')

  const tabs = [
    ...OBJECTS.map((o) => ({ id: o.id, label: o.label, href: `?show=${o.id}` })),
    { id: 'record', label: 'Record page', href: '?show=record&object=companies&id=co-kestrel' },
  ]

  function shownRows(o: PreviewObject): RecordRow[] {
    if (demoState === 'loading' || demoState === 'empty') return []
    const all = applyView(rows[o], ATTRIBUTES[o], working[o])
    return o === 'people' ? all.slice(0, peopleShown) : all
  }
  function totalOf(o: PreviewObject): number {
    return applyView(rows[o], ATTRIBUTES[o], working[o]).length
  }

  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

  function edit(o: PreviewObject, recordId: string, attributeId: string, value: RecordValue): void {
    const row = rows[o].find((r) => r.id === recordId)
    if (!row) throw new Error(`no ${o} record ${recordId}`)
    row.values[attributeId] = value
    if (attributeId === TITLE_ATTRIBUTE[o] && typeof value === 'string') row.title = value
  }

  function selectView(o: PreviewObject, id: string): void {
    const v = views[o].find((x) => x.id === id)
    if (!v) return
    activeId[o] = id
    working[o] = structuredClone($state.snapshot(v))
  }

  function saveView(o: PreviewObject, v: ViewState): void {
    views[o] = views[o].map((x) => (x.id === activeId[o] ? { ...structuredClone($state.snapshot(v)), id: x.id } : x))
  }

  function saveAsNew(o: PreviewObject, v: ViewState): void {
    const id = `v-${o}-${views[o].length + 1}`
    views[o] = [...views[o], { ...structuredClone($state.snapshot(v)), id }]
    activeId[o] = id
    working[o] = structuredClone($state.snapshot(v))
  }

  async function searchMembers(query: string) {
    await wait(150)
    const q = query.toLocaleLowerCase()
    return MEMBERS.filter((mem) => mem.title.toLocaleLowerCase().includes(q))
  }
  async function searchRecords(attribute: RecordAttribute, query: string) {
    await wait(200)
    if (attribute.type !== 'record') throw new Error(`${attribute.slug} is not a relation`)
    const q = query.toLocaleLowerCase()
    return rows.companies.filter((c) => c.title.toLocaleLowerCase().includes(q)).map((c) => ({ id: c.id, title: c.title, image: c.image ?? null }))
  }

  function open(o: PreviewObject, id: string): void {
    void goto(`?show=record&object=${o}&id=${id}`)
  }

  function move(recordId: string, stageId: string, beforeId: string | null): void {
    const list = rows.deals
    const row = list.find((r) => r.id === recordId)
    if (!row) return
    row.values['d-stage'] = stageId
    reorder(recordId, beforeId)
  }
  function reorder(recordId: string, beforeId: string | null): void {
    const list = rows.deals
    const from = list.findIndex((r) => r.id === recordId)
    const [row] = list.splice(from, 1)
    const at = beforeId === null ? list.length : list.findIndex((r) => r.id === beforeId)
    list.splice(at < 0 ? list.length : at, 0, row)
  }
  function addDeal(stageId: string): void {
    const n = rows.deals.length + 1
    rows.deals.push({ id: `de-new-${n}`, title: `New deal ${n}`, values: { 'd-name': `New deal ${n}`, 'd-stage': stageId, 'd-value': null } })
  }

  async function loadMorePeople(): Promise<void> {
    loadingMore = true
    await wait(600)
    peopleShown += 10
    loadingMore = false
  }

  function deleteSelected(o: PreviewObject, ids: string[]): void {
    rows[o] = rows[o].filter((r) => !ids.includes(r.id))
    selected[o] = []
  }

  const record = $derived(rows[object].find((r) => r.id === recordId) ?? null)
  const recordSuggestions = $derived(object === 'companies' && recordId !== 'co-kestrel' ? [] : suggestions[object])
</script>

<svelte:head>
  <title>{docTitle('Records preview')}</title>
</svelte:head>

<PageFrame testid="records-preview">
  <PageHeader title="Records preview" description="The core's records UI with made-up data (dev and e2e harness only). Edits stay in this tab." />
  <nav class="mt-4 inline-flex rounded-full bg-muted p-1" aria-label="Preview">
    {#each tabs as tab (tab.id)}
      <a
        href={tab.href}
        aria-current={show === tab.id ? 'page' : undefined}
        class={[
          'rounded-full px-3.5 py-1.5 text-sm whitespace-nowrap',
          show === tab.id ? 'bg-card text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground',
        ]}
        data-testid="records-preview-tab-{tab.id}">{tab.label}</a
      >
    {/each}
  </nav>

  {#if show === 'record'}
    {#if record}
      {@const o = object}
      {@const rec = record}
      <div class="mt-6">
        <a class="text-xs text-muted-foreground hover:text-foreground" href="?show={o}">← {OBJECTS.find((x) => x.id === o)?.label}</a>
        <div class="mt-3">
          <RecordPage
            record={rec}
            attributes={ATTRIBUTES[o]}
            objectLabel={OBJECTS.find((x) => x.id === o)?.singular}
            counts={{ activity: 7, lists: LIST_ENTRIES.length }}
            onEdit={(id, attr, value) => edit(o, id, attr, value)}
            suggestions={recordSuggestions}
            onAcceptSuggestion={(s) => {
              edit(o, rec.id, s.attribute, s.value)
              suggestions[o] = suggestions[o].filter((x) => x !== s)
            }}
            onDismissSuggestion={(s) => {
              suggestions[o] = suggestions[o].filter((x) => x !== s)
            }}
            {searchMembers}
            {searchRecords}
          >
            {#snippet actions()}
              <button type="button" class="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-sm hover:bg-muted">
                <Mail class="size-3.5" aria-hidden="true" />Compose email
              </button>
              <button type="button" class="inline-flex h-8 items-center gap-1.5 rounded-full bg-primary px-3 text-sm text-primary-foreground hover:bg-primary/85">
                <Plus class="size-3.5" aria-hidden="true" />Add to list
              </button>
            {/snippet}
            {#snippet activity()}
              <RecordTimeline items={timelineOf(rec.title)} today="2026-12-15" />
            {/snippet}
            {#snippet notes()}
              <div class="rounded-lg border border-border bg-card p-4 text-sm leading-relaxed">
                <p class="font-medium">Rollout notes</p>
                <p class="mt-1 text-muted-foreground">Operations owns the budget. Start with the Berlin team (40 seats), then Hamburg in March.</p>
              </div>
            {/snippet}
            {#snippet lists()}
              <RecordLists entries={LIST_ENTRIES} />
            {/snippet}
            {#snippet related()}
              <RelatedRecords groups={o === 'companies' ? relatedOf(rec.id) : []} />
            {/snippet}
          </RecordPage>
        </div>
      </div>
    {:else}
      <p class="mt-6 text-sm text-muted-foreground">No such record.</p>
    {/if}
  {:else}
    {@const o = object}
    {@const v = working[o]}
    <div class="mt-6 flex flex-col gap-3">
      <RecordsToolbar
        bind:this={toolbars[o]}
        attributes={ATTRIBUTES[o]}
        views={views[o]}
        activeViewId={activeId[o]}
        view={working[o]}
        count={demoState ? 0 : totalOf(o)}
        onViewChange={(next) => (working[o] = next)}
        onSelectView={(id) => selectView(o, id)}
        onSaveView={(next) => saveView(o, next)}
        onSaveAsNew={(next) => saveAsNew(o, next)}
        {searchMembers}
        {searchRecords}
      >
        {#snippet actions()}
          <button
            type="button"
            class="inline-flex h-7 items-center gap-1.5 rounded-full bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/85"
            onclick={() => (o === 'deals' ? addDeal('lead') : undefined)}
          >
            <Plus class="size-3.5" aria-hidden="true" />New {OBJECTS.find((x) => x.id === o)?.singular.toLowerCase()}
          </button>
        {/snippet}
      </RecordsToolbar>

      {#if v.kind === 'board' && v.groupBy}
        <RecordsBoard
          label={OBJECTS.find((x) => x.id === o)?.label ?? o}
          attributes={ATTRIBUTES[o]}
          rows={shownRows(o)}
          statusAttribute={v.groupBy}
          cardAttributes={v.columns.map((c) => c.attribute)}
          sumAttribute={v.sumAttribute ?? null}
          loading={demoState === 'loading'}
          onOpen={(id) => open(o, id)}
          onMove={move}
          onReorder={reorder}
          onAdd={addDeal}
        />
      {:else}
        <RecordsTable
          label={OBJECTS.find((x) => x.id === o)?.label ?? o}
          attributes={ATTRIBUTES[o]}
          rows={shownRows(o)}
          columns={working[o].columns}
          titleLabel={ATTRIBUTES[o].find((a) => a.id === TITLE_ATTRIBUTE[o])?.title ?? 'Name'}
          titleAttribute={TITLE_ATTRIBUTE[o]}
          sorts={working[o].sorts}
          bind:selected={selected[o]}
          loading={demoState === 'loading' || loadingMore}
          hasMore={o === 'people' && !demoState && peopleShown < totalOf('people')}
          onLoadMore={loadMorePeople}
          onOpen={(id) => open(o, id)}
          onEdit={(id, attr, value) => edit(o, id, attr, value)}
          onColumnsChange={(columns) => (working[o] = { ...working[o], columns })}
          onSortsChange={(sorts) => (working[o] = { ...working[o], sorts })}
          onFilterBy={(attr) => toolbars[o]?.filterBy(attr)}
          {searchMembers}
          {searchRecords}
        >
          {#snippet bulkActions(ids)}
            <button
              type="button"
              class="inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-xs hover:bg-primary-foreground/15"
              onclick={() => deleteSelected(o, ids)}
            >
              <Trash2 class="size-3.5" aria-hidden="true" />Delete
            </button>
            <button type="button" class="inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-xs hover:bg-primary-foreground/15">
              <Plus class="size-3.5" aria-hidden="true" />Add to list
            </button>
          {/snippet}
          {#snippet empty()}
            <p class="font-medium text-foreground">No {OBJECTS.find((x) => x.id === o)?.label.toLowerCase()} yet</p>
            <p>Import a CSV or add the first one with “New”.</p>
          {/snippet}
        </RecordsTable>
      {/if}
    </div>
  {/if}
</PageFrame>
