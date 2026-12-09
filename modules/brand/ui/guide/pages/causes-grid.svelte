<script lang="ts">
  import type { GuideState } from '../../../guide/guide-state.svelte'
  import { m } from '$lib/paraglide/messages.js'
  import { listOf } from '../../../guide/progress'
  import type { Field, Step } from '../../../guide/steps'
  import CircleWord from '../circle-word.svelte'

  /** 1.2 (workbook page 3): the 17 goals of the United Nations as a grid; circle up to three. */
  let { guide, step }: { guide: GuideState; step: Step } = $props()

  const field = $derived(step.fields.find((f) => f.id === 'causes') as Field & { type: 'circle' })
  const on = $derived(listOf(guide.guide, field.id))
  const max = $derived(field.max ?? Infinity)
  const ghost = $derived(guide.example ? (field.ex?.[guide.shownKind] ?? []) : [])
  /** The goal's sentence with its [keyword] marked. */
  const parts = (text: string) => text.split(/(\[[^\]]+\])/).filter(Boolean).map((p) => (p.startsWith('[') ? { kw: true, t: p.slice(1, -1) } : { kw: false, t: p }))
</script>

<div class="flex flex-col gap-4">
  <p class="text-sm text-muted-foreground" role="status">{m.brand_guide_circled_of({ n: on.length, max: field.max ?? 0 })}</p>
  <div class="overflow-hidden">
    <div class="-m-px grid gap-px bg-foreground/70 sm:grid-cols-2 lg:grid-cols-3" data-testid="guide-causes">
      {#each field.options as o (o.id)}
        <div class="flex min-h-28 items-center bg-card px-7 py-5">
          <CircleWord picked={on.includes(o.id)} ghost={ghost.includes(o.id)} wide disabled={on.length >= max} class="flex-col gap-1 px-1 py-0.5" onclick={() => guide.toggle(field.id, o.id, on, max)}>
            <span class="text-[0.6875rem] text-muted-foreground tabular-nums">{o.id} · {o.label[guide.locale]}</span>
            <span class="text-sm leading-snug font-semibold tracking-[0.01em] uppercase">
              {#each parts(o.text?.[guide.locale] ?? '') as p, i (i)}<span class={p.kw ? 'font-bold text-foreground' : 'text-foreground/55'}>{p.t}</span>{/each}
            </span>
          </CircleWord>
        </div>
      {/each}
      <div class="hidden bg-card lg:block" aria-hidden="true"></div>
    </div>
  </div>
</div>
