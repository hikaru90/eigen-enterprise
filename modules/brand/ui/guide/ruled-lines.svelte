<script lang="ts">
  import type { GuideState } from '../../guide/guide-state.svelte'
  import X from '@lucide/svelte/icons/x'
  import { tick } from 'svelte'
  import { m } from '$lib/paraglide/messages.js'
  import { exampleOf, fillPlaceholder } from '../../guide/placeholder'
  import { rawListOf } from '../../guide/progress'
  import type { Field } from '../../guide/steps'

  /**
   * A `lines` field: short lines written one under the other on ruled lines. There is always one
   * empty line at the end while there is room; Enter goes to the next line.
   */
  let { guide, field, dense = false, bullets = false, minLines = 1 }: { guide: GuideState; field: Field & { type: 'lines' }; dense?: boolean; bullets?: boolean; /** Ruled lines shown even when empty, like on paper. */ minLines?: number } = $props()

  let list = $state<HTMLDivElement | null>(null)
  const lines = $derived(rawListOf(guide.guide, field.id))
  const shown = $derived.by(() => {
    const filled = lines.filter((v) => v.trim() !== '').length
    const exampleCount = field.ex?.[guide.shownKind].length ?? 0
    const want = guide.example ? Math.max(lines.length + (lines.at(-1)?.trim() === '' ? 0 : 1), exampleCount) : lines.length + (lines.at(-1)?.trim() === '' || lines.length === 0 ? 0 : 1)
    return Array.from({ length: Math.min(field.max, Math.max(minLines, want, filled)) }, (_, i) => lines[i] ?? '')
  })
  const guidance = $derived(fillPlaceholder(field.placeholder, { g: guide.guide, locale: guide.locale, example: exampleOf(field, guide.shownKind, guide.locale, 0) }))

  function hintFor(i: number): string {
    const ex = exampleOf(field, guide.shownKind, guide.locale, i)
    if (guide.example) return ex
    const filled = lines.filter((v) => v.trim() !== '').length
    if (i !== filled) return ''
    return filled === 0 ? guidance : m.brand_guide_one_more()
  }
  async function next(i: number) {
    if (i + 1 >= field.max) return
    if (lines.length <= i + 1) guide.setLine(field.id, i + 1, '')
    await tick()
    list?.querySelectorAll('textarea')[i + 1]?.focus()
  }
</script>

<div class="flex flex-col" bind:this={list} role="group" aria-label={field.label[guide.locale]}>
  {#each shown as line, i (i)}
    <div class="group/line flex items-start gap-2 border-b border-foreground/20 focus-within:border-foreground/60 {dense ? 'py-1' : 'py-1.5'}">
      {#if bullets}<span class="mt-[0.6rem] size-1 shrink-0 rounded-full bg-foreground/50" aria-hidden="true"></span>{/if}
      <!-- Empty, it is as tall as its placeholder needs (field sizing ignores the placeholder). -->
      <textarea
        rows={line === '' && hintFor(i).length > 40 ? 2 : 1}
        class="{line === '' ? '' : 'field-sizing-content'} min-w-0 flex-1 resize-none overflow-hidden bg-transparent outline-none placeholder:text-muted-foreground/75 {guide.example ? 'placeholder:italic' : ''} {dense ? 'text-sm' : ''}"
        aria-label="{field.label[guide.locale]} {i + 1}"
        placeholder={hintFor(i)}
        value={line}
        disabled={!guide.canEdit}
        oninput={(e) => guide.setLine(field.id, i, e.currentTarget.value)}
        onkeydown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            void next(i)
          }
        }}
      ></textarea>
      {#if line.trim() !== '' && guide.canEdit}
        <button type="button" class="mt-0.5 rounded-full p-0.5 text-muted-foreground opacity-0 group-focus-within/line:opacity-100 group-hover/line:opacity-100 hover:text-foreground focus-visible:opacity-100" aria-label={m.brand_guide_remove_line({ n: i + 1 })} onclick={() => guide.removeLine(field.id, i)}><X class="size-3.5" /></button>
      {/if}
    </div>
  {/each}
</div>
