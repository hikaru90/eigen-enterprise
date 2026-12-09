<script lang="ts">
  import ArrowRight from '@lucide/svelte/icons/arrow-right'
  import Check from '@lucide/svelte/icons/check'
  import Lock from '@lucide/svelte/icons/lock'
  import { tick, untrack } from 'svelte'
  import { replaceState } from '$app/navigation'
  import { resolve } from '$app/paths'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import { m } from '$lib/paraglide/messages.js'
  import { guideApi, type GuideApi } from '../../guide/guide-api'
  import { GuideState } from '../../guide/guide-state.svelte'
  import { nextOpen, statusOf, stepsOf, textOf, type Guide, type GuidePerson } from '../../guide/progress'
  import { PILLARS, stepById, type Locale, type PillarId } from '../../guide/steps'
  import FrameworkGrid from './framework-grid.svelte'
  import GuideScreen from './guide-screen.svelte'
  import GuideSheet from './guide-sheet.svelte'

  /**
   * The brand guideline (plan/phase-brand-process.md). Its home is the framework: three pillars
   * with three parts each, filling as the company writes and decides. A click opens a part's
   * screens, which follow the workbook page by page. Saved as it is written; the decision model
   * looks at an answer when its field is left; suggestions are written on request. The decider
   * decides, also against both.
   */
  let {
    initial,
    initialStep = null,
    people,
    me,
    canEdit,
    locale,
    api = guideApi(m.brand_guide_request_what()),
  }: { initial: Guide; initialStep?: string | null; people: GuidePerson[]; me: string; canEdit: boolean; locale: Locale; api?: GuideApi } = $props()

  const guide = untrack(() => new GuideState(initial, locale, canEdit, api, initialStep))
  let readAll = $state(false)
  let confirmReset = $state(false)
  let screen = $state<{ focusHeading: () => void } | null>(null)
  let top = $state<HTMLDivElement | null>(null)

  const g = $derived(guide.guide)
  const decider = $derived(people.find((p) => p.id === textOf(g, 'decider')) ?? null)
  const started = $derived(statusOf(g, stepById('start')) === 'decided')
  const upNext = $derived(nextOpen(g))
  const name = $derived(textOf(g, 'name').trim())
  const kindField = stepById('start').fields.find((f) => f.id === 'kind')
  const kindText = $derived(kindField?.type === 'cards' ? (kindField.options.find((o) => o.id === guide.kind)?.text[locale] ?? '') : '')
  const AROUND: PillarId[] = ['show', 'use']

  function syncUrl(id: string | null) {
    const url = new URL(window.location.href)
    if (id) url.searchParams.set('step', id)
    else url.searchParams.delete('step')
    // eslint-disable-next-line svelte/no-navigation-without-resolve -- resolve() plus a query string
    replaceState(`${resolve('/brand')}${url.search}`, {})
  }

  async function open(id: string) {
    void guide.flush()
    guide.stepId = id
    guide.example = false
    guide.checkError = null
    guide.actionError = null
    guide.warned = null
    syncUrl(id)
    await tick()
    top?.scrollIntoView({ block: 'start' })
    screen?.focusHeading()
    void guide.check(stepById(id))
  }
  async function home() {
    void guide.flush()
    guide.stepId = null
    guide.example = false
    syncUrl(null)
    await tick()
    top?.scrollIntoView({ block: 'start' })
  }
</script>

<svelte:window onpagehide={() => void guide.flush(true)} />

<div bind:this={top} class="mt-8 flex scroll-mt-24 flex-col gap-8 [--guide-ink:color-mix(in_oklab,var(--tone-yellow)_82%,#000)] dark:[--guide-ink:var(--tone-yellow)]" data-testid="brand-guide">
  {#if !canEdit}<p class="text-sm text-muted-foreground">{m.brand_guide_read_only()}</p>{/if}

  {#if guide.stepId === null}
    <!-- The home: the framework (workbook page 1). -->
    <section class="flex flex-col gap-8" aria-labelledby="guide-home-title" data-testid="guide-home-page">
      <header class="flex flex-col gap-3">
        <span class="text-xs font-semibold tracking-[0.1em] text-muted-foreground uppercase">{m.brand_guide_framework()}</span>
        <h2 id="guide-home-title" class="text-3xl leading-tight font-medium tracking-[-0.03em] break-words sm:text-4xl">{name ? m.brand_guide_home_title({ name }) : m.brand_guide_home_title_unnamed()}</h2>
        <p class="max-w-2xl text-[1.0625rem] leading-relaxed text-muted-foreground">{m.brand_guide_home_intro()}</p>
      </header>

      {#if !started}
        <div class="flex flex-col items-start gap-4 rounded-xl bg-card p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6" data-testid="guide-start-card">
          <div class="flex flex-col gap-1">
            <span class="font-medium">{m.brand_guide_start_title()}</span>
            <span class="text-sm text-muted-foreground">{m.brand_guide_start_text()}</span>
          </div>
          <Button size="lg" onclick={() => open('start')}>{m.brand_guide_start_go()}<ArrowRight /></Button>
        </div>
      {:else}
        <div class="flex flex-wrap items-center gap-x-6 gap-y-3">
          {#if upNext && upNext !== 'start'}
            {@const s = stepById(upNext)}
            <Button size="lg" onclick={() => open(upNext)} data-testid="guide-continue">{m.brand_guide_continue({ title: `${s.number ?? ''} ${s.title[locale]}`.trim() })}<ArrowRight /></Button>
          {/if}
          <p class="text-sm text-muted-foreground">
            {m.brand_guide_started({ name: decider?.name ?? '…', kind: kindText })}
            <button type="button" class="ml-1 underline underline-offset-4 hover:text-foreground" onclick={() => open('start')}>{m.brand_guide_change()}</button>
          </p>
        </div>
      {/if}

      <FrameworkGrid {guide} onopen={(id) => void open(id)} />

      <div class="grid gap-3 sm:grid-cols-3">
        {#each [{ id: 'canvas', title: m.brand_guide_check_title(), text: m.brand_guide_check_text() }, ...AROUND.map((p) => ({ id: stepsOf(p)[0]!.id, title: PILLARS.find((x) => x.id === p)!.title[locale], text: PILLARS.find((x) => x.id === p)!.question[locale] }))] as card (card.id)}
          {@const st = statusOf(g, stepById(card.id))}
          <button type="button" class="flex flex-col gap-1 rounded-xl bg-card p-4 text-left transition-colors hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden" onclick={() => open(card.id)} data-testid="guide-around-{card.id}">
            <span class="flex items-center justify-between gap-2 font-medium">{card.title}{#if st === 'locked'}<Lock class="size-3.5 text-muted-foreground" aria-label={m.brand_guide_status_locked()} />{:else if st === 'decided'}<Check class="size-3.5" aria-label={m.brand_guide_status_decided()} />{/if}</span>
            <span class="text-sm text-muted-foreground">{card.text}</span>
          </button>
        {/each}
      </div>

      <div class="flex flex-col gap-4">
        <Button variant="outline" class="self-start" aria-expanded={readAll} onclick={() => (readAll = !readAll)} data-testid="guide-read-all">{readAll ? m.brand_guide_read_all_hide() : m.brand_guide_read_all()}</Button>
        {#if readAll}<div class="max-w-3xl"><GuideSheet {guide} {people} onopen={(id) => void open(id)} /></div>{/if}
      </div>
    </section>
  {:else}
    <GuideScreen bind:this={screen} {guide} {people} {me} onopen={(id) => void open(id)} onhome={() => void home()} />
  {/if}

  <footer class="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
    {#if canEdit && (!decider || decider.id === me) && Object.keys(g.answers).length > 0}
      {#if confirmReset}
        <span>{m.brand_guide_reset_ask()}</span>
        <Button
          variant="destructive"
          size="sm"
          onclick={() => {
            confirmReset = false
            void guide.reset()
            void home()
          }}>{m.brand_guide_reset_yes()}</Button
        >
        <Button variant="ghost" size="sm" onclick={() => (confirmReset = false)}>{m.brand_guide_cancel()}</Button>
      {:else}
        <Button variant="ghost" size="sm" onclick={() => (confirmReset = true)}>{m.brand_guide_reset()}</Button>
      {/if}
    {/if}
    {#if canEdit}
      <span class="ml-auto flex items-center gap-2" role="status" data-testid="guide-saved">
        {#if guide.saving === 'failed'}
          <span class="text-destructive">{m.brand_guide_save_failed()}</span>
          <Button variant="outline" size="sm" onclick={() => void guide.flush()}>{m.brand_guide_save_again()}</Button>
        {:else if guide.saving === 'idle'}{g.id ? m.brand_guide_saved() : ''}{:else}{m.brand_guide_saving()}{/if}
      </span>
    {/if}
  </footer>
  {#if guide.saveError}<ErrorNotice error={guide.saveError.error} agent={guide.saveError.agent} attempted={m.brand_guide_attempted()} />{/if}
</div>

<style>
  /* Ruled paper behind a text that is written on lines (Impact, Aspiration, Ideal). */
  :global(.ruled-paper) {
    line-height: 1.75rem;
    background-image: repeating-linear-gradient(to bottom, transparent 0, transparent calc(1.75rem - 1px), color-mix(in oklab, var(--foreground) 20%, transparent) calc(1.75rem - 1px), color-mix(in oklab, var(--foreground) 20%, transparent) 1.75rem);
    background-attachment: local;
    min-height: 7rem;
  }
</style>
