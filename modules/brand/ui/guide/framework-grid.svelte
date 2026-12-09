<script lang="ts">
  import type { GuideState } from '../../guide/guide-state.svelte'
  import Check from '@lucide/svelte/icons/check'
  import { m } from '$lib/paraglide/messages.js'
  import { filledRows, partEntry, statusOf, stepsOfPart, textOf } from '../../guide/progress'
  import { PARTS, PILLARS, stepById, type PartId } from '../../guide/steps'

  /**
   * The framework (the workbook's page 1): Brand Core, Brand Positioning and Brand Persona with
   * three parts each. On the home of Company → Brand it is the page itself and fills with the
   * statements as they are written and decided; on every screen it is the small map of where you are.
   */
  let { guide, mini = false, onopen }: { guide: GuideState; mini?: boolean; onopen: (stepId: string) => void } = $props()

  const g = $derived(guide.guide)
  const loc = $derived(guide.locale)
  const here = $derived(guide.stepId ? stepById(guide.stepId).part : undefined)
  const columns = (['core', 'positioning', 'persona'] as const).map((pillar) => ({ pillar, parts: PARTS.filter((p) => p.pillar === pillar) }))

  function statement(part: PartId): string {
    if (part === 'values') return filledRows(g, 'values').map((v) => v.name?.trim()).filter(Boolean).join(' · ')
    if (part === 'audience') return textOf(g, 'audience') || textOf(g, 'customer')
    if (part === 'market') return textOf(g, 'difference')
    if (part === 'tagline') return textOf(g, 'tagline')
    return textOf(g, part)
  }
  function stateOf(part: PartId): 'none' | 'open' | 'started' | 'decided' | 'again' {
    const p = PARTS.find((x) => x.id === part)!
    if (!p.statement) return 'none'
    const st = statusOf(g, stepById(p.statement))
    if (st === 'decided' || st === 'again') return st
    return stepsOfPart(part).some((s) => statusOf(g, s) !== 'open') ? 'started' : 'open'
  }
  const progress = (part: PartId) => {
    const steps = stepsOfPart(part)
    return { done: steps.filter((s) => ['decided', 'noted'].includes(statusOf(g, s))).length, all: steps.length, minutes: steps.reduce((n, s) => n + (s.minutes ?? 0), 0) }
  }
  function open(part: PartId) {
    const entry = partEntry(g, part)
    if (entry) onopen(entry.id)
  }
</script>

{#if mini}
  <div class="grid w-fit grid-cols-3 gap-[3px]" role="group" aria-label={m.brand_guide_framework()} data-testid="guide-mini-map">
    {#each [0, 1, 2] as row (row)}
      {#each columns as col (col.pillar)}
        {@const p = col.parts[row]!}
        {@const st = stateOf(p.id)}
        <button
          type="button"
          class="size-2.5 rounded-[2px] transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden disabled:cursor-default {st === 'decided'
            ? 'bg-foreground'
            : st === 'again'
              ? 'bg-[var(--tone-coral)]'
              : st === 'started'
                ? 'bg-foreground/35'
                : 'bg-foreground/12'} {here === p.id ? 'ring-2 ring-[var(--guide-ink)] ring-offset-1 ring-offset-background' : ''}"
          title={p.title[loc]}
          aria-label={p.title[loc]}
          aria-current={here === p.id ? 'step' : undefined}
          disabled={!p.statement}
          onclick={() => open(p.id)}
        ></button>
      {/each}
    {/each}
  </div>
{:else}
  <div class="grid gap-y-8 rounded-xl bg-card px-4 py-6 text-card-foreground sm:px-8 sm:py-8 lg:grid-cols-3 lg:gap-y-0" data-testid="guide-framework">
    {#each columns as col, ci (col.pillar)}
      <section class="flex min-w-0 flex-col {ci < 2 ? 'lg:border-r-2 lg:border-foreground/80' : ''}" aria-labelledby="pillar-{col.pillar}">
        <h3 id="pillar-{col.pillar}" class="pb-4 text-center text-sm font-semibold">{PILLARS.find((p) => p.id === col.pillar)!.title[loc]}</h3>
        {#each col.parts as p, ri (p.id)}
          {@const st = stateOf(p.id)}
          {@const text = statement(p.id)}
          {@const pr = progress(p.id)}
          <div class="flex min-h-28 lg:min-h-36">
            <span class="w-8 shrink-0 rotate-180 text-center text-[0.8125rem] font-semibold [writing-mode:vertical-rl]">{p.title[loc]}</span>
            <div class="flex min-w-0 flex-1 py-1.5 lg:mr-4 {ri > 0 ? 'border-t-2 border-foreground/80' : ''}">
            <button
              type="button"
              class="group/cell flex min-w-0 flex-1 flex-col gap-2 rounded-md px-3 py-2.5 text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden enabled:hover:bg-muted/60 disabled:cursor-default"
              disabled={!p.statement}
              data-testid="guide-part-{p.id}"
              onclick={() => open(p.id)}
            >
              <span class="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span class="tabular-nums">{p.number}</span>
                {#if st === 'decided'}
                  <span class="flex items-center gap-1 text-foreground"><Check class="size-3.5" aria-hidden="true" />{m.brand_guide_status_decided()}</span>
                {:else if st === 'again'}
                  <span class="text-warning">{m.brand_guide_status_again()}</span>
                {:else if st === 'started'}
                  <span>{m.brand_guide_part_progress({ done: pr.done, all: pr.all })}</span>
                {:else if st === 'open' && pr.minutes > 0}
                  <span>{m.brand_guide_part_time({ pages: pr.all, minutes: pr.minutes })}</span>
                {/if}
              </span>
              {#if !p.statement}
                <span class="text-sm text-muted-foreground">{m.brand_guide_part_later()}</span>
              {:else if text}
                <span class="line-clamp-5 text-[0.9375rem] leading-snug break-words {st === 'decided' ? '' : 'text-muted-foreground'}">{text}</span>
              {:else}
                <span class="text-sm text-muted-foreground">{p.question[loc]}</span>
              {/if}
            </button>
            </div>
          </div>
        {/each}
      </section>
    {/each}
  </div>
{/if}
