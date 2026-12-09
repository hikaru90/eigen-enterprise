<script lang="ts">
  import type { GuideState } from '../../../guide/guide-state.svelte'
  import Plus from '@lucide/svelte/icons/plus'
  import X from '@lucide/svelte/icons/x'
  import { m } from '$lib/paraglide/messages.js'
  import { columnExample, fillPlaceholder } from '../../../guide/placeholder'
  import { filledRows, labelsOf, listOf, rowsOf } from '../../../guide/progress'
  import { stepById, type Field, type Row, type Step } from '../../../guide/steps'

  /**
   * 3.3 (workbook page 9): three to five rows, each a value and what it stands for, with what it
   * costs (ours, optional) under it. The circled values from 3.2 are offered first; the good side
   * of 3.1 stands above as what the values should make likely; the example company's values stand
   * greyed beside it.
   */
  let { guide, step }: { guide: GuideState; step: Step } = $props()

  const g = $derived(guide.guide)
  const loc = $derived(guide.locale)
  const field = $derived(step.fields.find((f) => f.id === 'values') as Field & { type: 'rows' })
  const col = (id: string) => field.columns.find((c) => c.id === id)!
  const rows = $derived.by<Row[]>(() => {
    const have = rowsOf(g, field.id)
    return [...have, ...Array.from({ length: Math.max(0, field.min - have.length) }, () => ({}))]
  })
  const filled = $derived(filledRows(g, field.id).filter((r) => (r.name ?? '').trim() !== '').length)
  const circled = $derived([...labelsOf(g, stepById('valueList').fields.find((f) => f.id === 'valuePool')!, loc), ...listOf(g, 'valueOwn')])
  const named = $derived(rows.map((r) => (r.name ?? '').trim().toLowerCase()))
  const offered = $derived(circled.filter((v) => !named.includes(v.toLowerCase())))
  const good = $derived([...listOf(g, 'expPos'), ...listOf(g, 'feelPos')])
  const exampleRows = $derived(Array.from({ length: col('name').ex?.length ?? 0 }, (_, i) => ({ name: columnExample(col('name'), guide.shownKind, loc, i), means: columnExample(col('means'), guide.shownKind, loc, i) })))
  const KIND_NAME = $derived(stepById('start').fields.find((f) => f.id === 'kind'))

  function hint(c: string, row: Row, i: number): string {
    if (guide.example) return columnExample(col(c), guide.shownKind, loc, i)
    return fillPlaceholder(col(c).placeholder, { g, locale: loc, row, example: columnExample(col(c), guide.shownKind, loc, i) })
  }
  function takeValue(v: string) {
    const i = rows.findIndex((r) => !(r.name ?? '').trim())
    if (i >= 0) guide.setCell(field.id, i, 'name', v)
    else if (rows.length < field.max) guide.setCell(field.id, rows.length, 'name', v)
  }
  function remove(i: number) {
    guide.set(field.id, rows.filter((_, j) => j !== i).map((r) => ({ ...r })))
  }
</script>

<div class="flex flex-col gap-8">
  {#if good.length > 0}
    <p class="text-sm text-muted-foreground"><span class="font-medium text-foreground">{m.brand_guide_values_make_likely()}</span> {good.join(' · ')}</p>
  {/if}
  {#if offered.length > 0 && guide.canEdit}
    <div class="flex flex-wrap items-center gap-1.5">
      <span class="mr-1 text-xs text-muted-foreground">{m.brand_guide_from({ where: `${stepById('valueList').number} ${stepById('valueList').title[loc]}` })}</span>
      {#each offered as v (v)}
        <button type="button" class="rounded-full bg-muted px-2.5 py-0.5 text-sm transition-colors hover:bg-[var(--tone-yellow)]/30 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden disabled:opacity-40" disabled={filled >= field.max} onclick={() => takeValue(v)}>{v}</button>
      {/each}
    </div>
  {/if}

  <div class="grid gap-10 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:gap-12">
    <div class="flex flex-col gap-1">
      <p class="mb-2 text-sm text-muted-foreground" role="status" data-testid="guide-values-count">{m.brand_guide_values_count({ n: filled, min: field.min, max: field.max })}</p>
      {#each rows as row, i (i)}
        <div class="group/row flex items-start gap-2 border-b-[1.5px] border-foreground/60 py-2.5 focus-within:border-foreground">
          <div class="flex min-w-0 flex-1 flex-col gap-1">
            <div class="flex flex-wrap items-baseline gap-x-2 gap-y-1 sm:flex-nowrap">
              <input
                class="w-full min-w-0 bg-transparent text-[1.0625rem] font-medium outline-none placeholder:font-normal placeholder:text-muted-foreground/75 sm:w-56 sm:shrink-0 {guide.example ? 'placeholder:italic' : ''}"
                aria-label="{col('name').label[loc]} {i + 1}"
                placeholder={hint('name', row, i)}
                value={row.name ?? ''}
                disabled={!guide.canEdit}
                oninput={(e) => guide.setCell(field.id, i, 'name', e.currentTarget.value)}
              />
              <span class="hidden text-muted-foreground sm:inline" aria-hidden="true">—</span>
              <textarea
                rows="1"
                class="field-sizing-content w-full min-w-0 flex-1 resize-none bg-transparent outline-none placeholder:text-muted-foreground/75 {guide.example ? 'placeholder:italic' : ''}"
                aria-label="{col('means').label[loc]} {i + 1}"
                placeholder={hint('means', row, i)}
                value={row.means ?? ''}
                disabled={!guide.canEdit}
                oninput={(e) => guide.setCell(field.id, i, 'means', e.currentTarget.value)}
              ></textarea>
            </div>
            <textarea
              rows="1"
              class="field-sizing-content w-full resize-none bg-transparent text-sm text-muted-foreground outline-none placeholder:text-muted-foreground/60 sm:pl-[15.25rem] {guide.example ? 'placeholder:italic' : ''}"
              aria-label="{col('costs').label[loc]} {i + 1}"
              placeholder={hint('costs', row, i)}
              value={row.costs ?? ''}
              disabled={!guide.canEdit}
              oninput={(e) => guide.setCell(field.id, i, 'costs', e.currentTarget.value)}
            ></textarea>
          </div>
          {#if rows.length > field.min && guide.canEdit}
            <button type="button" class="mt-1 rounded-full p-1 text-muted-foreground hover:text-foreground" aria-label={m.brand_guide_remove_row({ n: i + 1 })} onclick={() => remove(i)}><X class="size-4" /></button>
          {/if}
        </div>
      {/each}
      {#if rows.length < field.max && guide.canEdit}
        <button type="button" class="mt-2 flex items-center gap-1.5 self-start rounded-full px-2 py-1 text-sm text-muted-foreground hover:text-foreground" onclick={() => guide.set(field.id, [...rows.map((r) => ({ ...r })), {}])}><Plus class="size-4" />{field.add?.[loc]}</button>
      {/if}
    </div>

    <aside class="flex flex-col text-muted-foreground/70 {guide.example ? 'lg:invisible' : ''}" aria-label={m.brand_guide_for_example()}>
      <span class="mb-2 text-xs tracking-[0.08em] uppercase">{m.brand_guide_for_example()}</span>
      {#if KIND_NAME?.type === 'cards'}<span class="mb-1 text-lg italic">{KIND_NAME.options.find((o) => o.id === guide.shownKind)?.text[loc]}</span>{/if}
      {#each exampleRows as r, i (i)}
        <span class="border-b-[1.5px] border-foreground/10 py-2.5">{r.name} — {r.means}</span>
      {/each}
    </aside>
  </div>
</div>
