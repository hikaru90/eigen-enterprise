<script lang="ts">
  import type { GuideState } from '../../guide/guide-state.svelte'
  import Plus from '@lucide/svelte/icons/plus'
  import X from '@lucide/svelte/icons/x'
  import { Button } from '$lib/components/ui/button'
  import { Input } from '$lib/components/ui/input'
  import { Textarea } from '$lib/components/ui/textarea'
  import { m } from '$lib/paraglide/messages.js'
  import { currentReview, filledRows, joined, listOf, readersOf, reviewAbout, reviewKey, rowsOf, textOf, type GuidePerson } from '../../guide/progress'
  import { stepById, type Column, type Field, type Row } from '../../guide/steps'
  import { shownPlaceholder } from '../../guide/placeholder'
  import PictureInput from './picture-input.svelte'
  import PositionMap from './position-map.svelte'
  import Verdict from './verdict.svelte'

  /** One field of a step, drawn from its description (modules/brand/guide/steps.ts). */
  let { guide, field, people, onopen }: { guide: GuideState; field: Field; people: GuidePerson[]; onopen: (stepId: string) => void } = $props()

  const loc = $derived(guide.locale)
  const g = $derived(guide.guide)

  const id = $derived(`guide-${field.id}`)
  const single = $derived(['line', 'text', 'member', 'pick'].includes(field.type))
  const rows = $derived.by<Row[]>(() => {
    if (field.type !== 'rows') return []
    const have = rowsOf(g, field.id)
    return [...have, ...Array.from({ length: Math.max(0, field.min - have.length) }, () => ({}))]
  })
  const sentence = $derived('join' in field && field.join ? joined(g, field.join, loc) : null)
  const marked = $derived(guide.suggested?.step === guide.stepId && field.id === 'valuePool' ? (guide.suggested.values ?? []) : [])

  const example = (c: Column, i: number) => c.ex?.[i]?.[guide.kind][loc] ?? ''
  const gridOf = (columns: Column[]) =>
    columns.map((c) => (c.type === 'image' ? '8rem' : c.type === 'color' ? '3rem' : c.type === 'select' ? '8rem' : 'minmax(0,1fr)')).join(' ')

  const READER: Record<string, () => string> = {
    both: m.brand_guide_reader_both,
    audience_only: m.brand_guide_reader_audience_only,
    difference_only: m.brand_guide_reader_difference_only,
    neither: m.brand_guide_reader_neither,
  }
  /** Which step a reader's answer puts in question. */
  const REOPEN: Record<string, string[]> = { audience_only: ['difference'], difference_only: ['audience'], neither: ['audience', 'difference'] }

  function removeRow(index: number) {
    guide.set(field.id, rows.filter((_, i) => i !== index).map((r) => ({ ...r })))
  }
  function addRow() {
    guide.set(field.id, [...rows.map((r) => ({ ...r })), {}])
  }
</script>

<div class="flex flex-col gap-2">
  <div class="flex flex-col gap-0.5">
    {#if single}
      <label for={id} class="text-sm font-medium">{field.label[loc]}</label>
    {:else}
      <p class="text-sm font-medium" id="{id}-label">{field.label[loc]}</p>
    {/if}
    {#if field.hint}<p class="text-sm text-muted-foreground">{field.hint[loc]}</p>{/if}
  </div>

  {#if field.type === 'line'}
    <Input {id} class="h-10 bg-card" placeholder={shownPlaceholder(g, field, guide.shownKind, loc, guide.example)} value={textOf(g, field.id)} oninput={(e) => guide.set(field.id, e.currentTarget.value)} />
  {:else if field.type === 'text'}
    <Textarea
      {id}
      class={field.result ? 'min-h-20 bg-card md:text-base' : 'min-h-16 bg-card'}
      placeholder={shownPlaceholder(g, field, guide.shownKind, loc, guide.example)}
      value={textOf(g, field.id)}
      oninput={(e) => guide.set(field.id, e.currentTarget.value)}
    />
    {#if sentence && sentence !== textOf(g, field.id)}
      <div class="flex flex-wrap items-center gap-3">
        <Button
          variant="outline"
          size="sm"
          onclick={() => {
            guide.set(field.id, sentence)
            void guide.check(guide.step)
          }}>{m.brand_guide_use_joined()}</Button
        >
        <p class="min-w-0 flex-1 text-sm text-muted-foreground">{sentence}</p>
      </div>
    {/if}
  {:else if field.type === 'member'}
    <select
      {id}
      class="h-10 rounded-md border border-input bg-card px-3 text-sm focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-hidden"
      value={textOf(g, field.id)}
      onchange={(e) => guide.set(field.id, e.currentTarget.value)}
    >
      <option value="">{m.brand_guide_choose_person()}</option>
      {#each people as p (p.id)}<option value={p.id}>{p.name}</option>{/each}
    </select>
  {:else if field.type === 'cards'}
    <div class="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-labelledby="{id}-label">
      {#each field.options as o (o.id)}
        {@const on = textOf(g, field.id) === o.id || (field.id === 'kind' && guide.kind === o.id)}
        <button
          type="button"
          role="radio"
          aria-checked={on}
          class="flex flex-col gap-1 rounded-lg px-3.5 py-3 text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden {on
            ? 'bg-primary text-primary-foreground'
            : 'bg-muted hover:bg-secondary'}"
          onclick={() => guide.set(field.id, o.id)}
        >
          <span class="text-sm font-medium">{o.label[loc]}</span>
          <span class="text-sm {on ? '' : 'text-muted-foreground'}">{o.text[loc]}</span>
        </button>
      {/each}
    </div>
  {:else if field.type === 'chips'}
    {@const on = listOf(g, field.id)}
    <div class="flex flex-wrap gap-1.5" role="group" aria-labelledby="{id}-label">
      {#each field.options as o (o.id)}
        {@const picked = on.includes(o.id)}
        <button
          type="button"
          aria-pressed={picked}
          disabled={!picked && on.length >= (field.max ?? Infinity)}
          class="rounded-full px-3 py-1.5 text-sm transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden disabled:opacity-40 {picked
            ? 'bg-primary text-primary-foreground'
            : 'bg-muted hover:bg-secondary'} {marked.includes(o.id) ? 'ring-2 ring-[var(--tone-yellow)]' : ''}"
          onclick={() => guide.toggle(field.id, o.id, on, field.max)}>{o.label[loc]}</button
        >
      {/each}
    </div>
    {#if guide.suggested?.step === guide.stepId && field.id === 'valuePool'}
      <p class="text-sm text-muted-foreground">{marked.length > 0 ? m.brand_guide_suggest_values_found() : m.brand_guide_suggest_values_none()}</p>
    {/if}
  {:else if field.type === 'scales'}
    {@const now = rowsOf(g, field.id)[0] ?? {}}
    <div class="flex flex-col gap-2.5">
      {#each field.options as o (o.id)}
        <label class="grid grid-cols-[6rem_minmax(0,1fr)_6.5rem] items-center gap-3 text-sm">
          <span>{o.a[loc]}</span>
          <input
            type="range"
            min="1"
            max="6"
            step="1"
            class="w-full accent-(--primary) {now[o.id] ? '' : 'opacity-40'}"
            aria-label={m.brand_guide_scale_label({ a: o.a[loc], b: o.b[loc] })}
            value={now[o.id] ?? '3'}
            oninput={(e) => guide.setCell(field.id, 0, o.id, e.currentTarget.value)}
          />
          <span class="text-right">{o.b[loc]}</span>
        </label>
      {/each}
    </div>
  {:else if field.type === 'image'}
    <PictureInput {guide} value={textOf(g, field.id)} label={field.label[loc]} class="h-28 w-52" onchange={(v) => guide.set(field.id, v)} />
  {:else if field.type === 'map'}
    <PositionMap {guide} />
  {:else if field.type === 'pick'}
    {@const options = [...new Set(filledRows(g, field.from).map((r) => (r[field.column] ?? '').trim()).filter(Boolean))]}
    {#if options.length > 0}
      <div class="flex flex-col items-start gap-1.5">
        {#each options as o (o)}
          {@const review = currentReview(g, reviewKey.text(guide.step.id, o), reviewAbout.text(o))}
          <div class="flex max-w-full flex-wrap items-center gap-x-3 gap-y-1">
          <button
            type="button"
            aria-pressed={textOf(g, field.id) === o}
            class="max-w-full rounded-2xl px-3.5 py-1.5 text-left text-sm transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden {textOf(g, field.id) === o
              ? 'bg-primary text-primary-foreground'
              : 'bg-muted hover:bg-secondary'}"
            onclick={() => {
              guide.set(field.id, o)
              void guide.check(guide.step)
            }}>{o}</button
          >
          {#if review}<Verdict verdict={review.verdict} short />{/if}
          </div>
        {/each}
      </div>
    {/if}
    <Input {id} class="h-10 bg-card md:text-base" value={textOf(g, field.id)} oninput={(e) => guide.set(field.id, e.currentTarget.value)} />
  {:else if field.type === 'rows'}
    <div class="flex flex-col gap-3">
      {#each rows as row, i (i)}
        <div class="group/row flex items-start gap-1">
          <div class="grid min-w-0 flex-1 gap-2 max-sm:!grid-cols-1" style="grid-template-columns:{gridOf(field.columns)}">
            {#each field.columns as c (c.id)}
              <div class="flex min-w-0 flex-col gap-1">
                <span class="text-xs text-muted-foreground {i > 0 ? 'sm:hidden' : ''}" aria-hidden="true">{c.label[loc]}</span>
                {#if c.type === 'image'}
                  <PictureInput {guide} value={row[c.id] ?? ''} label="{c.label[loc]} {i + 1}" class="h-20 w-32" onchange={(v) => guide.setCell(field.id, i, c.id, v)} />
                {:else if c.type === 'color'}
                  <label
                    class="relative flex h-10 w-12 items-center justify-center overflow-hidden rounded-md border border-input focus-within:ring-2 focus-within:ring-ring {row[c.id] ? '' : 'bg-card'}"
                    style={row[c.id] ? `background:${row[c.id]}` : ''}
                  >
                    {#if !row[c.id]}<Plus class="size-4 text-muted-foreground" aria-hidden="true" />{/if}
                    <input
                      type="color"
                      class="absolute inset-0 size-full cursor-pointer opacity-0"
                      aria-label="{c.label[loc]} {i + 1}"
                      value={row[c.id] || '#888888'}
                      oninput={(e) => guide.setCell(field.id, i, c.id, e.currentTarget.value)}
                    />
                  </label>
                {:else if c.type === 'select'}
                  <select
                    class="h-10 rounded-md border border-input bg-card px-2 text-sm focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-hidden"
                    aria-label="{c.label[loc]} {i + 1}"
                    value={row[c.id] ?? ''}
                    onchange={(e) => guide.setCell(field.id, i, c.id, e.currentTarget.value)}
                  >
                    <option value="">{m.brand_guide_choose()}</option>
                    {#each c.options ?? [] as o (o.id)}<option value={o.id}>{o.label[loc]}</option>{/each}
                  </select>
                {:else}
                  <Textarea
                    dictation={false}
                    rows={1}
                    class="min-h-10 resize-none bg-card"
                    aria-label="{c.label[loc]} {i + 1}"
                    placeholder={example(c, i)}
                    value={row[c.id] ?? ''}
                    oninput={(e) => guide.setCell(field.id, i, c.id, e.currentTarget.value)}
                  />
                {/if}
              </div>
            {/each}
          </div>
          {#if rows.length > field.min}
            <Button variant="ghost" size="icon-sm" class={i === 0 ? 'mt-6' : 'mt-1 max-sm:mt-6'} aria-label={m.brand_guide_remove_row({ n: i + 1 })} onclick={() => removeRow(i)}><X /></Button>
          {/if}
        </div>
      {/each}
      {#if field.id === 'readers'}
        <ul class="flex flex-col gap-1 empty:hidden">
          {#each readersOf(g) as reader, i (i)}
            {@const review = currentReview(g, reviewKey.reader(reader), reviewAbout.reader(g, reader))}
            {#if review}
              <li class="flex flex-wrap items-center gap-x-3 text-sm">
                <span class="font-medium">{reader.who || i + 1}</span>
                <span class={review.verdict === 'both' ? 'text-success' : 'text-warning'}>{READER[review.verdict]?.() ?? ''}</span>
                {#each REOPEN[review.verdict] ?? [] as id (id)}
                  <button type="button" class="underline underline-offset-4" onclick={() => onopen(id)}>{m.brand_guide_reader_open({ title: stepById(id).title[loc] })}</button>
                {/each}
              </li>
            {/if}
          {/each}
        </ul>
      {/if}
      {#if field.add && rows.length < field.max}
        <Button variant="ghost" size="sm" class="self-start" onclick={addRow}><Plus />{field.add[loc]}</Button>
      {/if}
    </div>
  {/if}
</div>
