<script lang="ts">
  import type { GuideState } from '../../guide/guide-state.svelte'
  import { shownPlaceholder } from '../../guide/placeholder'
  import { textOf } from '../../guide/progress'
  import { STEPS, type Field } from '../../guide/steps'
  import DictationField from '$lib/voice/dictation-field.svelte'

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
  let el = $state<HTMLInputElement | HTMLTextAreaElement | null>(null)
  const shown = $derived(placeholder ?? shownPlaceholder(guide.guide, field, guide.shownKind, guide.locale, guide.example))
</script>

{#if single}
  <DictationField field={el} kind="input" testid="guide-{id}-voice">
  <input
    bind:this={el}
    aria-label={label}
    class="w-full min-w-0 rounded-sm bg-transparent pr-9 outline-none focus:bg-muted/50 placeholder:text-muted-foreground {guide.example ? 'placeholder:italic' : ''} {className}"
    placeholder={shown}
    value={textOf(guide.guide, id)}
    oninput={(e) => guide.set(id, e.currentTarget.value)}
  />
  </DictationField>
{:else}
  <DictationField field={el} kind="textarea" testid="guide-{id}-voice">
  <textarea
    bind:this={el}
    aria-label={label}
    {rows}
    class="{grow ? 'field-sizing-content' : 'overflow-y-auto'} w-full min-w-0 resize-none rounded-sm bg-transparent pr-10 outline-none focus:bg-muted/50 placeholder:text-muted-foreground {guide.example ? 'placeholder:italic' : ''} {className}"
    placeholder={shown}
    value={textOf(guide.guide, id)}
    oninput={(e) => guide.set(id, e.currentTarget.value)}
  ></textarea>
  </DictationField>
{/if}
