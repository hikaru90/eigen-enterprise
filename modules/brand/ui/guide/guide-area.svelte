<script lang="ts">
  import type { GuideState } from '../../guide/guide-state.svelte'
  import { shownPlaceholder } from '../../guide/placeholder'
  import { textOf } from '../../guide/progress'
  import { STEPS, type Field } from '../../guide/steps'

  /**
   * A text written into the page: no box, it grows with what is written. Its placeholder says what
   * belongs there; with "show an example" on, the example company's answer stands there greyed and
   * goes away as soon as one types.
   */
  let {
    guide,
    id,
    label,
    rows = 2,
    single = false,
    grow = true,
    placeholder,
    class: className = '',
  }: { guide: GuideState; id: string; label: string; rows?: number; single?: boolean; grow?: boolean; placeholder?: string; class?: string } = $props()

  const field = $derived(STEPS.flatMap((s) => s.fields).find((f) => f.id === id) as Field)
  const shown = $derived(placeholder ?? shownPlaceholder(guide.guide, field, guide.shownKind, guide.locale, guide.example))
</script>

{#if single}
  <input
    aria-label={label}
    class="w-full min-w-0 bg-transparent outline-none placeholder:text-muted-foreground/75 {guide.example ? 'placeholder:italic' : ''} {className}"
    placeholder={shown}
    value={textOf(guide.guide, id)}
    oninput={(e) => guide.set(id, e.currentTarget.value)}
  />
{:else}
  <textarea
    aria-label={label}
    {rows}
    class="{grow ? 'field-sizing-content' : 'overflow-y-auto'} w-full min-w-0 resize-none bg-transparent outline-none placeholder:text-muted-foreground/75 {guide.example ? 'placeholder:italic' : ''} {className}"
    placeholder={shown}
    value={textOf(guide.guide, id)}
    oninput={(e) => guide.set(id, e.currentTarget.value)}
  ></textarea>
{/if}
