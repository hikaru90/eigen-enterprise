<script lang="ts">
  import type { GuideState } from '../../../guide/guide-state.svelte'
  import CornerLeftDown from '@lucide/svelte/icons/corner-left-down'
  import { m } from '$lib/paraglide/messages.js'
  import { exampleOf, shownPlaceholder } from '../../../guide/placeholder'
  import { blanksOf, frameOf, joined, labelsOf, listOf, textOf } from '../../../guide/progress'
  import { stepById, type Field, type Frame, type Step } from '../../../guide/steps'
  import DictationField from '$lib/voice/dictation-field.svelte'

  /**
   * A statement page (1.4 purpose, 2.2 vision; workbook pages 5 and 7): the sentence frame with its
   * blanks, each captioned like on paper. What the earlier pages hold is offered under the blank it
   * feeds; a greyed example of the example company stands below. The statement is the joined
   * sentence and stays in step with the blanks until the person rewrites it by hand.
   */
  let { guide, step }: { guide: GuideState; step: Step } = $props()

  const g = $derived(guide.guide)
  const loc = $derived(guide.locale)
  const result = $derived(step.fields.find((f) => f.type === 'text' && f.result) as Field & { type: 'text' })
  const frames = $derived(result.frames ?? [])
  const chosen = $derived(frameOf(g, result))
  const fieldOf = (id: string) => step.fields.find((f) => f.id === id) as Field
  const statement = $derived(textOf(g, result.id))

  /** Earlier answers offered for a blank: [where from, texts]. */
  function offers(blank: string): { from: string; texts: string[]; verb?: boolean }[] {
    const at = (stepId: string) => `${stepById(stepId).number} ${stepById(stepId).title[loc]}`
    const verbs = stepById('verbs').fields[0]!
    const of = (id: string) => [textOf(g, id).trim().replace(/[.]+$/, '')].filter(Boolean)
    switch (blank) {
      case 'contribution':
        return [
          { from: at('golden'), texts: listOf(g, 'contributions') },
          { from: at('verbs'), texts: labelsOf(g, verbs, loc).map((v) => (loc === 'en' ? v.toLowerCase() : v)), verb: true },
        ].filter((o) => o.texts.length > 0)
      case 'impact':
        return [{ from: at('golden'), texts: of('impactNote') }].filter((o) => o.texts.length > 0)
      case 'visionIdeal':
        return [{ from: at('horizon'), texts: of('ideal') }].filter((o) => o.texts.length > 0)
      case 'visionBe':
        return [{ from: at('horizon'), texts: of('aspiration') }].filter((o) => o.texts.length > 0)
      default:
        return []
    }
  }

  /** Writes a blank; the statement follows while it is empty or still the joined sentence. */
  function setBlank(frame: Frame, blank: string, value: string) {
    const before = joined(g, frame.text, loc)
    const following = statement.trim() === '' || statement === before
    if (result.frameField && chosen?.id !== frame.id) guide.set(result.frameField, frame.id)
    guide.set(blank, value)
    const after = joined(guide.guide, frame.text, loc)
    if (following && after) guide.set(result.id, after)
  }
  function take(frame: Frame, blank: string, text: string, verb: boolean) {
    const now = textOf(g, blank).trim()
    setBlank(frame, blank, verb && now ? `${text} ${now}` : text)
    void guide.check(step)
  }
  function choose(frame: Frame) {
    if (!result.frameField) return
    guide.set(result.frameField, frame.id)
    const s = joined(guide.guide, frame.text, loc)
    if (s && (statement.trim() === '' || frames.some((f) => joined(g, f.text, loc) === statement))) guide.set(result.id, s)
  }
  const missing = $derived(chosen ? blanksOf(chosen.text[loc]).filter((b) => !textOf(g, b).trim()).map((b) => fieldOf(b).label[loc]) : [])
  const pieces = (template: string) => template.split(/(\{\w+\})/).filter(Boolean)
  let statementEl = $state<HTMLTextAreaElement | null>(null)
</script>

<div class="flex flex-col gap-8">
  {#each frames as frame (frame.id)}
    {@const on = chosen?.id === frame.id}
    <div class="flex items-start gap-3 {frames.length > 1 && !on ? 'opacity-55 focus-within:opacity-100 hover:opacity-100' : ''}" data-testid="guide-frame-{frame.id}">
      {#if frames.length > 1}
        <button
          type="button"
          role="radio"
          aria-checked={on}
          aria-label={frame.label[loc]}
          class="mt-3 grid size-5 shrink-0 place-items-center rounded-full border-[1.5px] border-foreground/70 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden"
          onclick={() => choose(frame)}
        >
          {#if on}<span class="size-2.5 rounded-full bg-foreground"></span>{/if}
        </button>
      {/if}
      <div class="flex min-w-0 flex-1 flex-col gap-3">
        {#if frames.length > 1}<span class="text-xs text-muted-foreground">{frame.label[loc]}</span>{/if}
        <div class="flex flex-wrap items-start gap-x-2.5 gap-y-4 text-xl sm:text-[1.375rem]">
          {#each pieces(frame.text[loc]) as piece, i (i)}
            {#if piece.startsWith('{')}
              {@const blank = piece.slice(1, -1)}
              {@const f = fieldOf(blank)}
              {@const hint = shownPlaceholder(g, f, guide.shownKind, loc, guide.example)}
              {@const value = textOf(g, blank)}
              <span class="flex min-w-[12rem] flex-1 basis-56 flex-col items-stretch">
                <!-- Empty, the blank is as tall as its placeholder needs (field sizing ignores the placeholder). -->
                <textarea
                  rows={value === '' && hint.length > (blanksOf(frame.text[loc]).length > 1 ? 45 : 90) ? 2 : 1}
                  class="{value === '' ? '' : 'field-sizing-content'} w-full resize-none overflow-hidden border-b-2 border-foreground/60 bg-transparent pb-1 text-lg leading-snug outline-none placeholder:text-base placeholder:text-muted-foreground focus:border-foreground sm:text-xl {guide.example ? 'placeholder:italic' : ''}"
                  aria-label={f.label[loc]}
                  placeholder={hint}
                  {value}
                  disabled={!guide.canEdit}
                  oninput={(e) => setBlank(frame, blank, e.currentTarget.value.replace(/\n/g, ' '))}
                ></textarea>
                <span class="mt-1.5 text-center text-xs font-semibold tracking-[0.08em] text-muted-foreground uppercase">{f.label[loc]}</span>
                {#each offers(blank) as offer (offer.from)}
                  <span class="mt-2 flex flex-wrap items-center gap-1.5 text-sm">
                    <span class="text-xs text-muted-foreground">{m.brand_guide_from({ where: offer.from })}</span>
                    {#each offer.texts as t (t)}
                      <button
                        type="button"
                        class="max-w-full truncate rounded-full bg-muted px-2.5 py-0.5 text-left text-sm transition-colors hover:bg-[var(--tone-yellow)]/30 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden"
                        title={t}
                        onclick={() => take(frame, blank, t, offer.verb === true)}>{t}</button
                      >
                    {/each}
                  </span>
                {/each}
              </span>
            {:else}
              <!-- A closing full stop alone on a phone line looks lost: it shows from sm up. -->
              <span class="pt-1 whitespace-nowrap {piece.trim() === '.' ? 'max-sm:hidden' : ''}">{piece.trim()}</span>
            {/if}
          {/each}
        </div>
      </div>
    </div>
  {/each}

  <!-- Greyed below the frames, like on paper: each frame filled with the example company's blanks. -->
  <div class="flex flex-col gap-1.5 text-lg leading-relaxed text-muted-foreground" data-testid="guide-frame-example">
    <span class="text-xs tracking-[0.08em] uppercase">{m.brand_guide_for_example()}</span>
    {#each frames as frame (frame.id)}
      <p>
        {#each pieces(frame.text[loc]) as piece, i (i)}{#if piece.startsWith('{')}<span class="underline decoration-foreground/15 decoration-2 underline-offset-[6px]">{exampleOf(fieldOf(piece.slice(1, -1)), guide.shownKind, loc)}</span>{:else}{piece}{/if}{/each}
      </p>
    {/each}
  </div>

  <div class="flex flex-col gap-2 rounded-lg bg-muted/60 p-4 sm:p-5">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <label for="guide-statement" class="text-sm font-medium">{result.label[loc]}</label>
      <span class="flex items-center gap-1.5 text-xs text-muted-foreground"><CornerLeftDown class="size-3.5" aria-hidden="true" />{m.brand_guide_into_framework()}</span>
    </div>
    <DictationField field={statementEl} kind="textarea" disabled={!guide.canEdit} testid="guide-statement-voice">
    <textarea
      bind:this={statementEl}
      id="guide-statement"
      rows="2"
      class="field-sizing-content w-full resize-none rounded-sm bg-transparent pr-10 text-lg leading-snug outline-none focus:bg-background/60 placeholder:text-muted-foreground sm:text-xl"
      placeholder={m.brand_guide_statement_placeholder()}
      value={statement}
      disabled={!guide.canEdit}
      oninput={(e) => guide.set(result.id, e.currentTarget.value)}
    ></textarea>
    </DictationField>
    <p class="text-sm text-muted-foreground" role="status" data-testid="guide-missing">
      {#if missing.length > 0}{m.brand_guide_still_empty({ list: missing.join(', ') })}{:else if chosen && statement !== joined(g, chosen.text, loc)}{m.brand_guide_statement_own()}{:else}{m.brand_guide_statement_joined()}{/if}
    </p>
  </div>
</div>
