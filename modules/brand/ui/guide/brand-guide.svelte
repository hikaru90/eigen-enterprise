<script lang="ts">
  import ArrowLeft from '@lucide/svelte/icons/arrow-left'
  import Check from '@lucide/svelte/icons/check'
  import Lock from '@lucide/svelte/icons/lock'
  import Sparkles from '@lucide/svelte/icons/sparkles'
  import { tick, untrack } from 'svelte'
  import { prefersReducedMotion } from 'svelte/motion'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Textarea } from '$lib/components/ui/textarea'
  import { m } from '$lib/paraglide/messages.js'
  import { guideApi, type GuideApi } from '../../guide/guide-api'
  import { GuideState } from '../../guide/guide-state.svelte'
  import {
    answerReview,
    currentReview,
    filledRows,
    has,
    isFinished,
    isReady,
    missingForCanvas,
    restsOnChange,
    reviewAbout,
    reviewKey,
    statusOf,
    stepsOf,
    textOf,
    type Guide,
    type StepStatus,
    type Today, type GuidePerson } from '../../guide/progress'
  import { CANVAS_BOXES, FIT_PAIRS, PHASES, STEPS, stepById, type Locale, type PhaseId } from '../../guide/steps'
  import GuideField from './guide-field.svelte'
  import GuideSheet from './guide-sheet.svelte'
  import Verdict from './verdict.svelte'

  /**
   * The brand guideline (plan/phase-brand-process.md): one question at a time on the left, the
   * guideline it writes on the right. Saved as it is written; the decision model looks at an answer
   * when its field is left; suggestions are written on request. The decider decides, also against both.
   */
  let {
    initial,
    people,
    me,
    canEdit,
    locale,
    api = guideApi(m.brand_guide_request_what()),
  }: { initial: Guide; people: GuidePerson[]; me: string; canEdit: boolean; locale: Locale; api?: GuideApi } = $props()

  const guide = untrack(() => new GuideState(initial, locale, canEdit, api))
  let whole = $state(untrack(() => !canEdit))
  let confirmReset = $state(false)
  let sheet = $state<HTMLDivElement | null>(null)
  let heading = $state<HTMLHeadingElement | null>(null)

  const g = $derived(guide.guide)
  const step = $derived(guide.step)
  const index = $derived(STEPS.indexOf(step))
  const status = $derived(statusOf(g, step))
  const last = $derived(index === STEPS.length - 1)
  const missing = $derived(missingForCanvas(g))
  const today = $derived<Today>(g.today[step.id] ?? { text: '', verdict: '' })
  const todayAdvice = $derived(today.text.trim() ? currentReview(g, reviewKey.today(step.id), reviewAbout.today(g, step)) : null)
  const review = $derived(step.judge ? answerReview(g, step) : null)
  const holds = $derived(restsOnChange(g, step) ? currentReview(g, reviewKey.holds(step.id), reviewAbout.holds(g, step)) : null)
  const checking = $derived(guide.checking.has(step.id))
  const canSuggest = $derived(has(g, 'what') && has(g, 'customer') && has(g, 'problem'))
  const offersSuggestions = $derived(step.suggest !== undefined || step.id === 'values')
  const suggestions = $derived(guide.suggested?.step === step.id ? (guide.suggested.texts ?? []) : [])
  const decider = $derived(people.find((p) => p.id === textOf(g, 'decider')) ?? null)
  const mayDecide = $derived(canEdit && (step.id === 'start' || decider?.id === me))

  const boxTitle = (id: string) => (id === 'messages' ? m.brand_guide_sheet_tagline() : stepById(id).title[locale])
  const canvasText = (id: string): string =>
    id === 'values'
      ? filledRows(g, 'values').map((v) => v.name).join(', ')
      : id === 'proof'
        ? filledRows(g, 'proof').map((p) => p.text).join('; ')
        : textOf(g, id === 'messages' ? 'tagline' : id)

  const STATUS_TEXT: Record<StepStatus, () => string> = {
    open: m.brand_guide_status_open,
    draft: m.brand_guide_status_draft,
    decided: m.brand_guide_status_decided,
    again: m.brand_guide_status_again,
    locked: m.brand_guide_status_locked,
  }
  const FIT_TEXT: Record<string, () => string> = { fits: m.brand_guide_fit_fits, conflicts: m.brand_guide_fit_conflicts, cannot_tell: m.brand_guide_fit_cannot_tell }
  const TODAY_TEXT: Record<string, () => string> = { keep: m.brand_guide_today_keep, sharpen: m.brand_guide_today_sharpen, replace: m.brand_guide_today_replace }
  const VERDICTS = [
    ['keep', m.brand_guide_keep],
    ['sharpen', m.brand_guide_sharpen],
    ['replace', m.brand_guide_replace],
  ] as const

  const barOf = (s: StepStatus, current: boolean) =>
    s === 'decided' ? 'bg-foreground' : s === 'again' ? 'bg-[var(--tone-coral)]' : s === 'draft' || current ? 'bg-foreground/40' : 'bg-foreground/12'

  const decideLabel = $derived(
    guide.warned === step.id
      ? m.brand_guide_decide_anyway()
      : step.check === 'canvas'
        ? m.brand_guide_approve_canvas()
        : step.check === 'look'
          ? m.brand_guide_approve_look()
          : last
            ? m.brand_guide_finish()
            : holds?.verdict === 'holds'
              ? m.brand_guide_confirm()
              : m.brand_guide_decide(),
  )

  async function open(id: string) {
    void guide.flush()
    guide.stepId = id
    guide.checkError = null
    guide.actionError = null
    guide.warned = null
    whole = false
    await tick()
    heading?.focus({ preventScroll: true })
    heading?.scrollIntoView({ block: 'nearest' })
    // The guideline follows: its entry for this step moves into view inside the sheet's own pane.
    if (sheet && sheet.scrollHeight > sheet.clientHeight) {
      const entry = sheet.querySelector<HTMLElement>(`[data-entry="${id}"]`)
      const top = entry ? entry.getBoundingClientRect().top - sheet.getBoundingClientRect().top + sheet.scrollTop - 120 : 0
      sheet.scrollTo({ top: Math.max(0, top), behavior: prefersReducedMotion.current ? 'auto' : 'smooth' })
    }
    void guide.check(stepById(id))
  }
  function openPhase(phase: PhaseId) {
    const steps = stepsOf(phase)
    void open((steps.find((s) => statusOf(g, s) !== 'decided') ?? steps[0]!).id)
  }
  async function decide() {
    if (await guide.decide(step)) await open(guide.stepId)
  }
</script>

<svelte:window onpagehide={() => void guide.flush(true)} />

<div class="mt-8 flex flex-col gap-8">
  <nav class="grid grid-cols-5 gap-2 sm:gap-4" aria-label={m.brand_guide_phases()} data-testid="guide-phases">
    {#each PHASES as phase (phase.id)}
      {@const steps = stepsOf(phase.id)}
      {@const here = phase.id === step.phase && !whole}
      <button
        type="button"
        class="flex min-w-0 flex-col gap-2 rounded-md text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background focus-visible:outline-hidden"
        aria-current={here ? 'step' : undefined}
        data-testid="guide-phase-{phase.id}"
        onclick={() => openPhase(phase.id)}
      >
        <span class="flex w-full gap-0.5">
          {#each steps as s (s.id)}
            <span class="h-1.5 flex-1 rounded-full transition-colors {barOf(statusOf(g, s), here && s.id === step.id)}" title="{s.title[locale]}: {STATUS_TEXT[statusOf(g, s)]()}"></span>
          {/each}
        </span>
        <span class="flex max-w-full items-center gap-1 text-xs sm:gap-1.5 sm:text-sm {here ? 'font-medium' : 'text-muted-foreground'}">
          <span class="truncate">{phase.title[locale]}</span>
          {#if statusOf(g, steps[0]!) === 'locked'}<Lock class="size-3 shrink-0" aria-label={m.brand_guide_status_locked()} />{/if}
        </span>
        <span class="hidden text-sm text-muted-foreground lg:block">{phase.question[locale]}</span>
      </button>
    {/each}
  </nav>

  {#if !canEdit}<p class="text-sm text-muted-foreground">{m.brand_guide_read_only()}</p>{/if}

  <div class="grid items-start gap-8 {whole ? '' : 'lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] xl:gap-12'}">
    {#if !whole}
      <section class="flex max-w-2xl min-w-0 flex-col gap-7" aria-labelledby="guide-question" data-testid="guide-step" data-step={step.id}>
        <div class="flex flex-wrap gap-x-4 gap-y-1">
          {#each stepsOf(step.phase) as s (s.id)}
            {@const st = statusOf(g, s)}
            <button
              type="button"
              aria-current={s.id === step.id ? 'step' : undefined}
              data-testid="guide-tab-{s.id}"
              class="flex items-center gap-1 rounded-sm text-sm underline-offset-8 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden {s.id === step.id
                ? 'font-medium underline decoration-2'
                : 'text-muted-foreground hover:text-foreground'}"
              onclick={() => open(s.id)}
              >{s.title[locale]}{#if st === 'decided'}<Check class="size-3.5" aria-label={m.brand_guide_status_decided()} />{:else if st === 'again'}<span class="text-warning">({m.brand_guide_status_again()})</span>{/if}</button
            >
          {/each}
        </div>

        <div class="flex flex-col gap-2">
          <h2 id="guide-question" bind:this={heading} tabindex="-1" class="scroll-mt-32 text-2xl leading-tight font-medium tracking-[-0.02em] text-balance outline-hidden sm:text-[1.75rem]">{step.question[locale]}</h2>
          <p class="text-muted-foreground">{step.help[locale]}</p>
        </div>

        {#if status === 'locked'}
          <div class="flex flex-col items-start gap-3 rounded-lg bg-card p-5">
            <p>{m.brand_guide_locked({ name: decider?.name ?? m.brand_guide_the_decider() })}</p>
            <Button variant="outline" onclick={() => open('canvas')}>{m.brand_guide_to_canvas()}</Button>
          </div>
        {:else}
          {#if step.weak}
            <dl class="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
              <div class="flex flex-col gap-0.5"><dt class="text-muted-foreground">{m.brand_guide_weak()}</dt><dd>{step.weak[locale]}</dd></div>
              <div class="flex flex-col gap-0.5"><dt class="text-muted-foreground">{m.brand_guide_better()}</dt><dd>{step.better?.[guide.kind][locale]}</dd></div>
            </dl>
          {/if}

          <!-- A field that was left after a change reaches the decision model from here (change bubbles). -->
          <fieldset class="flex min-w-0 flex-col gap-7" disabled={!canEdit} onchange={() => void guide.check(step)}>
            <legend class="sr-only">{step.title[locale]}</legend>
            {#if holds}
              <p class="rounded-lg bg-card p-4 {holds.verdict === 'holds' ? '' : 'text-warning'}" role="status">{holds.verdict === 'holds' ? m.brand_guide_holds() : m.brand_guide_rewrite()}</p>
            {/if}

            {#if guide.hasHistory && step.today}
              <div class="flex flex-col gap-2">
                <label for="guide-today" class="text-sm font-medium">{m.brand_guide_today()}</label>
                <Textarea id="guide-today" class="min-h-14 bg-card" placeholder={m.brand_guide_today_placeholder()} value={today.text} oninput={(e) => guide.setToday(step, { text: e.currentTarget.value })} />
                {#if today.text.trim()}
                  <div class="flex flex-wrap items-center gap-1.5" role="group" aria-label={m.brand_guide_today_what()}>
                    {#each VERDICTS as [id, label] (id)}
                      <Button
                        size="sm"
                        variant={today.verdict === id ? 'default' : 'outline'}
                        class={todayAdvice?.verdict === id ? 'ring-2 ring-[var(--tone-yellow)]' : ''}
                        aria-pressed={today.verdict === id}
                        onclick={() => guide.setToday(step, { verdict: id })}>{label()}</Button
                      >
                    {/each}
                  </div>
                  {#if todayAdvice}<p class="text-sm text-muted-foreground" role="status">{TODAY_TEXT[todayAdvice.verdict]?.()}</p>{/if}
                {/if}
              </div>
            {/if}

            {#if step.check === 'canvas'}
              <div class="grid gap-px overflow-hidden rounded-lg bg-border sm:grid-cols-3" data-testid="guide-canvas">
                {#each CANVAS_BOXES as id (id)}
                  <button type="button" class="flex min-h-28 flex-col gap-1 bg-card p-3 text-left text-sm hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden focus-visible:ring-inset" onclick={() => open(id)}>
                    <span class="text-muted-foreground">{boxTitle(id)}</span>
                    <span class="break-words">{canvasText(id)}</span>
                  </button>
                {/each}
              </div>
              <div class="flex flex-col gap-2">
                <p class="text-sm font-medium">{m.brand_guide_fit_title()}</p>
                <ul class="flex flex-col divide-y divide-border rounded-lg bg-card px-4 text-sm" data-testid="guide-fit">
                  {#each FIT_PAIRS as pair (pair.id)}
                    {@const fit = currentReview(g, reviewKey.fit(pair.id), reviewAbout.fit(g, pair))}
                    <li class="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5">
                      <span>
                        <button type="button" class="underline-offset-4 hover:underline" onclick={() => open(pair.steps[0])}>{boxTitle(pair.steps[0])}</button>
                        +
                        <button type="button" class="underline-offset-4 hover:underline" onclick={() => open(pair.steps[1])}>{boxTitle(pair.steps[1])}</button>
                      </span>
                      <span class={fit?.verdict === 'fits' ? 'text-success' : fit?.verdict === 'conflicts' ? 'text-warning' : 'text-muted-foreground'}
                        >{fit ? FIT_TEXT[fit.verdict]?.() : checking ? m.brand_guide_checking() : '–'}</span
                      >
                    </li>
                  {/each}
                </ul>
              </div>
            {/if}

            {#each step.fields as field (field.id)}
              <GuideField {guide} {field} {people} onopen={(id) => void open(id)} />
            {/each}

            {#if offersSuggestions && canEdit}
              <div class="flex flex-col gap-3" data-testid="guide-suggest">
                <div class="flex flex-wrap items-center gap-3">
                  <Button variant="outline" disabled={!canSuggest || guide.suggesting} onclick={() => void guide.suggest(step)}>
                    <span class="grid size-4 place-items-center rounded-full bg-[var(--tone-yellow)] text-[#111111]"><Sparkles class="!size-2.5" aria-hidden="true" /></span>
                    {guide.suggesting ? m.brand_guide_suggesting() : step.id === 'values' ? m.brand_guide_suggest_values() : suggestions.length > 0 ? m.brand_guide_suggest_again() : m.brand_guide_suggest()}
                  </Button>
                  <p class="min-w-0 flex-1 text-sm text-muted-foreground">{canSuggest ? m.brand_guide_suggest_hint() : m.brand_guide_suggest_first()}</p>
                </div>
                {#if suggestions.length > 0}
                  <ul class="flex flex-col divide-y divide-border rounded-lg bg-card px-4">
                    {#each suggestions as s (s.text)}
                      <li class="flex items-start justify-between gap-4 py-3">
                        <span class="flex min-w-0 flex-col gap-0.5"><span>{s.text}</span><Verdict verdict={s.verdict} /></span>
                        <Button variant="secondary" size="sm" onclick={() => guide.take(step, s.text)}>{m.brand_guide_take()}</Button>
                      </li>
                    {/each}
                  </ul>
                {/if}
              </div>
            {/if}

            {#if step.good}
              <div class="flex flex-col gap-2 rounded-lg bg-card p-4" data-testid="guide-test">
                {#if step.fact}
                  <label class="flex cursor-pointer items-start gap-3">
                    <input type="checkbox" class="mt-1 size-4 accent-(--primary)" checked={g.confirmed.includes(step.id)} onchange={(e) => guide.confirm(step, e.currentTarget.checked)} />
                    <span class="flex flex-col gap-0.5"><span>{step.good[locale]}</span><span class="text-sm text-muted-foreground">{m.brand_guide_fact_hint()}</span></span>
                  </label>
                {:else}
                  <p>{step.good[locale]}</p>
                {/if}
                <p class="text-sm" role="status" data-testid="guide-verdict">
                  {#if checking}<span class="text-muted-foreground">{m.brand_guide_checking()}</span>
                  {:else if review}<Verdict verdict={review.verdict} />
                  {:else}<span class="text-muted-foreground">{m.brand_guide_not_checked()}</span>{/if}
                </p>
              </div>
            {:else if step.judge && (checking || review)}
              <p class="text-sm" role="status" data-testid="guide-verdict">
                {#if checking}<span class="text-muted-foreground">{m.brand_guide_checking()}</span>{:else if review}<Verdict verdict={review.verdict} />{/if}
              </p>
            {/if}
          </fieldset>

          {#if guide.checkError}<ErrorNotice error={guide.checkError.error} agent={guide.checkError.agent} attempted={m.brand_guide_attempted()} />{/if}
          {#if guide.actionError}<ErrorNotice error={guide.actionError.error} agent={guide.actionError.agent} attempted={m.brand_guide_attempted()} />{/if}

          <div class="flex flex-col gap-2 border-t border-border pt-5">
            <div class="flex flex-wrap items-center gap-2">
              {#if index > 0}
                <Button variant="ghost" size="lg" onclick={() => open(STEPS[index - 1]!.id)}><ArrowLeft />{m.brand_guide_back()}</Button>
              {/if}
              {#if status === 'decided' && !last}
                <Button size="lg" onclick={() => open(STEPS[index + 1]!.id)} data-testid="guide-next">{m.brand_guide_next()}</Button>
              {:else if mayDecide && status !== 'decided'}
                <Button size="lg" disabled={!isReady(g, step) || guide.deciding} onclick={decide} data-testid="guide-decide">{decideLabel}</Button>
              {/if}
              {#if !last && status !== 'decided' && (!mayDecide || !isReady(g, step))}
                <Button variant="ghost" size="lg" onclick={() => open(STEPS[index + 1]!.id)}>{mayDecide ? m.brand_guide_skip() : m.brand_guide_next()}</Button>
              {/if}
            </div>
            {#if guide.warned === step.id}<p class="text-sm text-muted-foreground" role="status">{m.brand_guide_decide_anyway_hint()}</p>{/if}
            {#if canEdit && !mayDecide && status !== 'decided'}
              <p class="text-sm text-muted-foreground">{decider ? m.brand_guide_only_decider({ name: decider.name }) : m.brand_guide_no_decider()}</p>
            {/if}
            {#if step.check === 'canvas' && missing.length > 0}
              <p class="text-sm text-muted-foreground">{m.brand_guide_still_open({ titles: missing.map((s) => s.title[locale]).join(', ') })}</p>
            {:else if step.check === 'look' && !isReady(g, step)}
              <p class="text-sm text-muted-foreground">{m.brand_guide_rules_first()}</p>
            {/if}
            {#if last && isFinished(g)}<p class="text-sm">{m.brand_guide_finished()}</p>{/if}
          </div>
        {/if}
      </section>
    {/if}

    <div bind:this={sheet} class="flex min-w-0 flex-col gap-3 {whole ? 'max-w-3xl' : 'lg:sticky lg:top-4 lg:max-h-[calc(100dvh-7rem)] lg:overflow-y-auto lg:rounded-lg'}">
      <GuideSheet {guide} {people} onopen={(id) => void open(id)} />
    </div>
  </div>

  <footer class="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
    <Button variant="outline" size="sm" onclick={() => (whole = !whole)}>{whole ? m.brand_guide_show_form() : m.brand_guide_show_whole()}</Button>
    {#if canEdit && (!decider || decider.id === me) && Object.keys(g.answers).length > 0}
      {#if confirmReset}
        <span>{m.brand_guide_reset_ask()}</span>
        <Button
          variant="destructive"
          size="sm"
          onclick={() => {
            confirmReset = false
            void guide.reset()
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
