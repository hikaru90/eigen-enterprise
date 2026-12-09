<script lang="ts">
  import type { GuideState } from '../../../guide/guide-state.svelte'
  import Plus from '@lucide/svelte/icons/plus'
  import { m } from '$lib/paraglide/messages.js'
  import { listOf, rawListOf } from '../../../guide/progress'
  import type { Field, Step } from '../../../guide/steps'
  import CircleWord from '../circle-word.svelte'

  /**
   * 3.2 (workbook page 10): values companies commonly name, in four columns; circle yours and add
   * your own, which stand circled at the end. Values the decision model found in your answers get
   * a dotted ring: a suggestion to circle, never circled for you.
   */
  let { guide, step }: { guide: GuideState; step: Step } = $props()

  const loc = $derived(guide.locale)
  const field = $derived(step.fields.find((f) => f.id === 'valuePool') as Field & { type: 'circle' })
  const ownField = $derived(step.fields.find((f) => f.id === 'valueOwn') as Field & { type: 'lines' })
  const on = $derived(listOf(guide.guide, field.id))
  const own = $derived(listOf(guide.guide, ownField.id))
  const ghost = $derived(guide.example ? (field.ex?.[guide.shownKind] ?? []) : [])
  const ghostOwn = $derived(guide.example && own.length === 0 ? (ownField.ex?.[guide.shownKind] ?? []).map((x) => x[loc]) : [])
  const hinted = $derived(guide.suggested?.step === step.id ? (guide.suggested.values ?? []) : [])
  // Values of the first version stay listed while they are circled, so nothing saved is lost.
  const options = $derived(field.options.filter((o) => !o.legacy || on.includes(o.id)))
  let adding = $state('')

  function add() {
    const v = adding.trim()
    if (!v || own.length >= ownField.max) return
    guide.set(ownField.id, [...own, v])
    adding = ''
  }
  function removeOwn(i: number) {
    guide.set(ownField.id, rawListOf(guide.guide, ownField.id).filter((x) => x.trim() !== '').filter((_, j) => j !== i))
  }
</script>

<div class="flex flex-col gap-5">
  <p class="text-sm text-muted-foreground" role="status">{on.length + own.length > 0 ? m.brand_guide_circled_n({ n: on.length + own.length }) : m.brand_guide_circled_none()}</p>
  <ul class="columns-2 gap-x-6 sm:columns-3 lg:columns-4" data-testid="guide-values">
    {#each options as o (o.id)}
      <li class="break-inside-avoid py-[3px]">
        <CircleWord picked={on.includes(o.id)} ghost={ghost.includes(o.id)} hint={hinted.includes(o.id)} class="px-1 text-[1.0625rem] text-foreground/85" onclick={() => guide.toggle(field.id, o.id, on)}>{o.label[loc]}</CircleWord>
      </li>
    {/each}
    {#each own as v, i (i)}
      <li class="break-inside-avoid py-[3px]">
        <CircleWord picked class="px-1 text-[1.0625rem]" onclick={() => removeOwn(i)}>{v}</CircleWord>
      </li>
    {/each}
    {#each ghostOwn as v (v)}
      <li class="break-inside-avoid py-[3px]"><span class="relative inline-flex px-1 text-[1.0625rem] text-muted-foreground italic">{v}<svg class="pointer-events-none absolute -inset-x-2.5 -inset-y-1.5 h-[calc(100%+0.75rem)] w-[calc(100%+1.25rem)]" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true"><ellipse cx="50" cy="20" rx="47" ry="17" fill="none" vector-effect="non-scaling-stroke" class="stroke-foreground/30 [stroke-dasharray:4_4] [stroke-width:1.5]" /></svg></span></li>
    {/each}
  </ul>
  {#if guide.canEdit && own.length < ownField.max}
    <form
      class="flex max-w-sm items-center gap-2 border-b border-foreground/20 py-1.5 focus-within:border-foreground/60"
      onsubmit={(e) => {
        e.preventDefault()
        add()
      }}
    >
      <Plus class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <input class="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground/75" aria-label={ownField.label[loc]} placeholder={m.brand_guide_add_own_value()} bind:value={adding} />
      {#if adding.trim()}<button type="submit" class="text-sm font-medium">{m.brand_guide_add()}</button>{/if}
    </form>
  {/if}
</div>
