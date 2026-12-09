<script lang="ts">
  import type { GuideState } from '../../guide/guide-state.svelte'
  import ArrowLeft from '@lucide/svelte/icons/arrow-left'
  import ArrowRight from '@lucide/svelte/icons/arrow-right'
  import Check from '@lucide/svelte/icons/check'
  import Clock from '@lucide/svelte/icons/clock'
  import Eye from '@lucide/svelte/icons/eye'
  import EyeOff from '@lucide/svelte/icons/eye-off'
  import Sparkles from '@lucide/svelte/icons/sparkles'
  import WandSparkles from '@lucide/svelte/icons/wand-sparkles'
  import ErrorNotice from '$lib/components/error-notice.svelte'
  import { Button } from '$lib/components/ui/button'
  import { Textarea } from '$lib/components/ui/textarea'
  import { m } from '$lib/paraglide/messages.js'
  import {
    answerReview,
    answerText,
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
    stepsOfPart,
    textOf,
    type GuidePerson,
    type StepStatus,
    type Today,
  } from '../../guide/progress'
  import { CANVAS_BOXES, FIT_PAIRS, KINDS, PILLARS, STEPS, stepById, type Flaw, type Kind } from '../../guide/steps'
  import FrameworkGrid from './framework-grid.svelte'
  import GuideField from './guide-field.svelte'
  import CausesGrid from './pages/causes-grid.svelte'
  import FeelingsGrid from './pages/feelings-grid.svelte'
  import GoldenCircle from './pages/golden-circle.svelte'
  import StatementFrame from './pages/statement-frame.svelte'
  import TopValues from './pages/top-values.svelte'
  import ValueList from './pages/value-list.svelte'
  import VerbColumns from './pages/verb-columns.svelte'
  import VisionTimeline from './pages/vision-timeline.svelte'
  import Verdict from './verdict.svelte'

  /**
   * One screen of the guideline (plan/phase-brand-process.md §2), five layers top to bottom: where
   * you are; why this matters; how to think about it; the page itself, drawn like the workbook's
   * page, with "show an example"; and for a statement the check, suggestions and Decide.
   */
  let { guide, people, me, onopen, onhome }: { guide: GuideState; people: GuidePerson[]; me: string; onopen: (id: string) => void; onhome: () => void } = $props()

  let heading = $state<HTMLHeadingElement | null>(null)
  export function focusHeading() {
    heading?.focus({ preventScroll: true })
  }

  const g = $derived(guide.guide)
  const loc = $derived(guide.locale)
  const step = $derived(guide.step)
  const index = $derived(STEPS.indexOf(step))
  const status = $derived(statusOf(g, step))
  const last = $derived(index === STEPS.length - 1)
  const pillar = $derived(PILLARS.find((p) => p.id === step.pillar)!)
  const siblings = $derived(step.part ? stepsOfPart(step.part) : step.pillar === 'start' ? [] : stepsOf(step.pillar))
  const missing = $derived(missingForCanvas(g))
  const today = $derived<Today>(g.today[step.id] ?? { text: '', verdict: '' })
  const todayAdvice = $derived(today.text.trim() ? currentReview(g, reviewKey.today(step.id), reviewAbout.today(g, step)) : null)
  const review = $derived(step.judge ? answerReview(g, step) : null)
  const tip = $derived(review && review.verdict !== 'good' ? (step.verdicts?.[review.verdict as Flaw]?.[loc] ?? null) : null)
  const holds = $derived(restsOnChange(g, step) ? currentReview(g, reviewKey.holds(step.id), reviewAbout.holds(g, step)) : null)
  const checking = $derived(guide.checking.has(step.id))
  const suggestNeeds = $derived(step.suggest?.needs ?? (step.id === 'valueList' ? ['what'] : ['what', 'customer', 'problem']))
  const canSuggest = $derived(suggestNeeds.every((id) => has(g, id)))
  const offersSuggestions = $derived(step.suggest !== undefined || step.id === 'valueList')
  const suggestions = $derived(guide.suggested?.step === step.id ? (guide.suggested.texts ?? []) : [])
  const decider = $derived(people.find((p) => p.id === textOf(g, 'decider')) ?? null)
  const mayDecide = $derived(guide.canEdit && (step.id === 'start' || decider?.id === me))
  const hasExample = $derived(step.diagram !== undefined)
  /** Pages that start with a short line on the left keep the example switch beside it. */
  const floatToggle = $derived(['golden', 'causes', 'verbs', 'valueList'].includes(step.diagram ?? ''))
  const kindField = stepById('start').fields.find((f) => f.id === 'kind')
  const kindName = (k: Kind) => (kindField?.type === 'cards' ? (kindField.options.find((o) => o.id === k)?.text[loc] ?? k) : k)

  const STATUS_TEXT: Record<StepStatus, () => string> = {
    open: m.brand_guide_status_open,
    draft: m.brand_guide_status_draft,
    noted: m.brand_guide_status_noted,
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
  const boxTitle = (id: string) => (id === 'messages' ? m.brand_guide_sheet_tagline() : stepById(id).title[loc])
  const canvasText = (id: string): string =>
    id === 'values'
      ? filledRows(g, 'values').map((v) => v.name).join(', ')
      : id === 'proof'
        ? filledRows(g, 'proof').map((p) => p.text).join('; ')
        : textOf(g, id === 'messages' ? 'tagline' : id)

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
  const next = $derived(STEPS[index + 1])
  const prev = $derived(STEPS[index - 1])

  function toggleExample() {
    guide.example = !guide.example
  }
  async function decide() {
    if (await guide.decide(step)) onopen(guide.stepId ?? step.id)
  }
</script>

<section class="flex min-w-0 flex-col gap-10" aria-labelledby="guide-question" data-testid="guide-step" data-step={step.id}>
  <!-- 1 · Where you are -->
  <header class="flex flex-col gap-5">
    <div class="flex items-center justify-between gap-4">
      <Button variant="ghost" size="sm" class="-ml-3" onclick={onhome} data-testid="guide-home"><ArrowLeft />{m.brand_guide_to_framework()}</Button>
      <FrameworkGrid {guide} mini {onopen} />
    </div>
    <div class="flex flex-col gap-4">
      <span class="text-xs font-semibold tracking-[0.1em] text-muted-foreground uppercase">{pillar.title[loc]}</span>
      <div class="flex items-start gap-4 sm:items-center sm:gap-5">
        {#if step.number}
          <span class="grid h-11 min-w-11 shrink-0 place-items-center rounded-full bg-foreground px-2 text-[0.9375rem] font-semibold text-background tabular-nums">{step.number}</span>
        {/if}
        <h2 id="guide-question" bind:this={heading} tabindex="-1" class="min-w-0 flex-1 scroll-mt-32 text-2xl leading-tight font-medium tracking-[-0.02em] text-balance outline-hidden sm:text-[1.75rem]">{step.question[loc]}</h2>
        {#if step.minutes}
          <span class="hidden shrink-0 items-center gap-2 text-[1.0625rem] font-medium sm:flex" title={m.brand_guide_minutes_title()}>{m.brand_guide_minutes({ n: step.minutes })}<Clock class="size-6" aria-hidden="true" /></span>
        {/if}
      </div>
    </div>
    {#if siblings.length > 1}
      <nav class="flex flex-wrap gap-x-5 gap-y-1.5" aria-label={step.part ? m.brand_guide_part_pages() : pillar.title[loc]}>
        {#each siblings as s (s.id)}
          {@const st = statusOf(g, s)}
          <button
            type="button"
            aria-current={s.id === step.id ? 'step' : undefined}
            data-testid="guide-tab-{s.id}"
            class="flex items-center gap-1.5 rounded-sm text-sm underline-offset-8 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden {s.id === step.id ? 'font-medium underline decoration-2' : 'text-muted-foreground hover:text-foreground'}"
            title="{s.title[loc]}: {STATUS_TEXT[st]()}"
            onclick={() => onopen(s.id)}
          >
            {#if s.number}<span class="tabular-nums">{s.number}</span>{/if}{s.title[loc]}
            {#if st === 'decided' || st === 'noted'}<Check class="size-3.5" aria-label={STATUS_TEXT[st]()} />{:else if st === 'again'}<span class="text-warning">({m.brand_guide_status_again()})</span>{/if}
          </button>
        {/each}
      </nav>
    {/if}
  </header>

  {#if status === 'locked'}
    <div class="flex flex-col items-start gap-3 rounded-lg bg-card p-5">
      <p>{m.brand_guide_locked({ name: decider?.name ?? m.brand_guide_the_decider() })}</p>
      <Button variant="outline" onclick={() => onopen('canvas')}>{m.brand_guide_to_canvas()}</Button>
    </div>
  {:else}
    <!-- 2 · Why this matters, 3 · How to think about it -->
    {#if step.why || step.think}
      <div class="grid gap-x-12 gap-y-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        {#if step.why}
          <div class="flex flex-col gap-2">
            <h3 class="text-sm font-semibold">{m.brand_guide_why_title()}</h3>
            <p class="max-w-prose text-[1.0625rem] leading-relaxed text-foreground/85">{step.why[loc]}</p>
          </div>
        {/if}
        {#if step.think}
          <div class="flex flex-col gap-2">
            <h3 class="text-sm font-semibold">{m.brand_guide_think_title()}</h3>
            <ol class="flex flex-col gap-2.5">
              {#each step.think as q, i (i)}
                <li class="flex gap-3 leading-snug"><span class="mt-px w-4 shrink-0 text-sm text-muted-foreground tabular-nums">{i + 1}</span><span>{q[loc]}</span></li>
              {/each}
            </ol>
          </div>
        {/if}
      </div>
    {:else}
      <p class="max-w-prose text-muted-foreground">{step.help[loc]}</p>
    {/if}

    {#if step.mistakes?.length}
      <details class="group/mistakes rounded-lg border border-border px-4 py-3 open:pb-4" data-testid="guide-mistakes">
        <summary class="cursor-pointer text-sm font-medium select-none marker:text-muted-foreground">{m.brand_guide_mistakes_title({ n: step.mistakes.length })}</summary>
        <dl class="mt-3 grid gap-x-8 gap-y-3 md:grid-cols-2">
          {#each step.mistakes as mk, i (i)}
            <div class="flex flex-col gap-0.5 text-sm">
              <dt class="text-muted-foreground">{mk.typical[loc]}</dt>
              <dd>{mk.tip[loc]}</dd>
            </div>
          {/each}
        </dl>
      </details>
    {/if}

    {#if holds}
      <p class="rounded-lg bg-card p-4 {holds.verdict === 'holds' ? '' : 'text-warning'}" role="status">{holds.verdict === 'holds' ? m.brand_guide_holds() : m.brand_guide_rewrite()}</p>
    {/if}

    {#if guide.hasHistory && step.today}
      <div class="flex flex-col gap-2">
        <label for="guide-today" class="text-sm font-medium">{m.brand_guide_today()}</label>
        <Textarea id="guide-today" class="min-h-14 bg-card" placeholder={m.brand_guide_today_placeholder()} value={today.text} disabled={!guide.canEdit} oninput={(e) => guide.setToday(step, { text: e.currentTarget.value })} />
        {#if today.text.trim()}
          <div class="flex flex-wrap items-center gap-1.5" role="group" aria-label={m.brand_guide_today_what()}>
            {#each VERDICTS as [id, label] (id)}
              <Button size="sm" variant={today.verdict === id ? 'default' : 'outline'} class={todayAdvice?.verdict === id ? 'ring-2 ring-[var(--tone-yellow)]' : ''} aria-pressed={today.verdict === id} onclick={() => guide.setToday(step, { verdict: id })}>{label()}</Button>
            {/each}
          </div>
          {#if todayAdvice}<p class="text-sm text-muted-foreground" role="status">{TODAY_TEXT[todayAdvice.verdict]?.()}</p>{/if}
        {/if}
      </div>
    {/if}

    <!-- 4 · The page. A field that was left after a change reaches the decision model from here (change bubbles). -->
    <fieldset class="relative flex min-w-0 flex-col gap-6 rounded-xl bg-card px-4 py-6 text-card-foreground sm:px-8 sm:py-8" disabled={!guide.canEdit} onchange={() => void guide.check(step)} data-testid="guide-page">
      <legend class="sr-only">{step.title[loc]}</legend>
      {#if hasExample}
        <div class="flex flex-wrap items-center justify-end gap-2 {floatToggle ? 'lg:absolute lg:top-5 lg:right-6 lg:z-10' : '-mt-1'}">
          {#if guide.example}
            <div class="flex flex-wrap items-center gap-1 rounded-full bg-muted p-0.5" role="radiogroup" aria-label={m.brand_guide_example_from()}>
              {#each KINDS as k (k)}
                <button type="button" role="radio" aria-checked={guide.shownKind === k} class="rounded-full px-2.5 py-1 text-xs transition-colors {guide.shownKind === k ? 'bg-card font-medium shadow-[0_1px_2px_rgb(0_0_0/0.08)]' : 'text-muted-foreground hover:text-foreground'}" onclick={() => (guide.exampleKind = k)}>{kindName(k)}</button>
              {/each}
            </div>
          {/if}
          <Button variant="outline" size="sm" aria-pressed={guide.example} onclick={toggleExample} data-testid="guide-example" disabled={false}>
            {#if guide.example}<EyeOff />{m.brand_guide_example_hide()}{:else}<Eye />{m.brand_guide_example_show()}{/if}
          </Button>
        </div>
      {/if}

      {#if step.diagram === 'golden'}<GoldenCircle {guide} {step} />
      {:else if step.diagram === 'causes'}<CausesGrid {guide} {step} />
      {:else if step.diagram === 'verbs'}<VerbColumns {guide} {step} />
      {:else if step.diagram === 'purpose' || step.diagram === 'vision'}<StatementFrame {guide} {step} />
      {:else if step.diagram === 'horizon'}<VisionTimeline {guide} {step} />
      {:else if step.diagram === 'feelings'}<FeelingsGrid {guide} {step} />
      {:else if step.diagram === 'valueList'}<ValueList {guide} {step} />
      {:else if step.diagram === 'topValues'}<TopValues {guide} {step} />
      {:else}
        {#if step.weak}
          <dl class="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
            <div class="flex flex-col gap-0.5"><dt class="text-muted-foreground">{m.brand_guide_weak()}</dt><dd>{step.weak[loc]}</dd></div>
            <div class="flex flex-col gap-0.5"><dt class="text-muted-foreground">{m.brand_guide_better()}</dt><dd>{step.better?.[guide.kind][loc]}</dd></div>
          </dl>
        {/if}
        {#if step.check === 'canvas'}
          <div class="grid gap-px overflow-hidden rounded-lg bg-border sm:grid-cols-3" data-testid="guide-canvas">
            {#each CANVAS_BOXES as id (id)}
              <button type="button" class="flex min-h-28 flex-col gap-1 bg-card p-3 text-left text-sm hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden focus-visible:ring-inset" onclick={() => onopen(id)}>
                <span class="text-muted-foreground">{boxTitle(id)}</span>
                <span class="break-words">{canvasText(id)}</span>
              </button>
            {/each}
          </div>
          <div class="flex flex-col gap-2">
            <p class="text-sm font-medium">{m.brand_guide_fit_title()}</p>
            <ul class="flex flex-col divide-y divide-border rounded-lg bg-muted/50 px-4 text-sm" data-testid="guide-fit">
              {#each FIT_PAIRS as pair (pair.id)}
                {@const fit = currentReview(g, reviewKey.fit(pair.id), reviewAbout.fit(g, pair))}
                <li class="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5">
                  <span>
                    <button type="button" class="underline-offset-4 hover:underline" onclick={() => onopen(pair.steps[0])}>{boxTitle(pair.steps[0])}</button>
                    +
                    <button type="button" class="underline-offset-4 hover:underline" onclick={() => onopen(pair.steps[1])}>{boxTitle(pair.steps[1])}</button>
                  </span>
                  <span class={fit?.verdict === 'fits' ? 'text-success' : fit?.verdict === 'conflicts' ? 'text-warning' : 'text-muted-foreground'}>{fit ? FIT_TEXT[fit.verdict]?.() : checking ? m.brand_guide_checking() : '–'}</span>
                </li>
              {/each}
            </ul>
          </div>
        {/if}
        {#each step.fields as field (field.id)}
          <GuideField {guide} {field} {people} onopen={(id) => onopen(id)} />
        {/each}
      {/if}

      {#if step.id === 'valueList' && guide.canEdit}
        <div class="flex flex-wrap items-center gap-3 border-t border-border pt-5">
          <Button variant="outline" disabled={!canSuggest || guide.suggesting} onclick={() => void guide.suggest(step)}>
            <span class="grid size-4 place-items-center rounded-full bg-[var(--tone-yellow)] text-[#111111]"><Sparkles class="!size-2.5" aria-hidden="true" /></span>
            {guide.suggesting ? m.brand_guide_suggesting() : m.brand_guide_suggest_values()}
          </Button>
          <p class="min-w-0 flex-1 text-sm text-muted-foreground" role="status">
            {#if guide.suggested?.step === step.id}{(guide.suggested.values ?? []).length > 0 ? m.brand_guide_suggest_values_found() : m.brand_guide_suggest_values_none()}{:else}{canSuggest ? m.brand_guide_suggest_values_hint() : m.brand_guide_suggest_first({ what: stepById('golden').title[loc] })}{/if}
          </p>
        </div>
      {/if}
    </fieldset>

    {#if guide.checkError}<ErrorNotice error={guide.checkError.error} agent={guide.checkError.agent} attempted={m.brand_guide_attempted()} />{/if}

    <!-- 5 · The result: suggestions, the check, Decide -->
    {#if step.suggest && guide.canEdit}
      <div class="flex flex-col gap-3" data-testid="guide-suggest">
        <div class="flex flex-wrap items-center gap-3">
          <Button variant="outline" disabled={!canSuggest || guide.suggesting} onclick={() => void guide.suggest(step)}>
            <span class="grid size-4 place-items-center rounded-full bg-[var(--tone-yellow)] text-[#111111]"><Sparkles class="!size-2.5" aria-hidden="true" /></span>
            {guide.suggesting && !guide.suggested?.sharpen ? m.brand_guide_suggesting() : suggestions.length > 0 && !guide.suggested?.sharpen ? m.brand_guide_suggest_again() : m.brand_guide_suggest()}
          </Button>
          <p class="min-w-0 flex-1 text-sm text-muted-foreground">{canSuggest ? m.brand_guide_suggest_hint() : m.brand_guide_suggest_first({ what: [...new Set(suggestNeeds.filter((id) => !has(g, id)).map((id) => STEPS.find((s) => s.fields.some((f) => f.id === id))?.title[loc] ?? id))].join(', ') })}</p>
        </div>
        {#if suggestions.length > 0}
          <ul class="flex flex-col divide-y divide-border rounded-lg bg-card px-4">
            {#each suggestions as s (s.text)}
              <li class="flex items-start justify-between gap-4 py-3">
                <span class="flex min-w-0 flex-col gap-0.5">
                  {#if guide.suggested?.sharpen}<span class="text-xs text-muted-foreground">{m.brand_guide_sharpened()}</span>{/if}
                  <span>{s.text}</span><Verdict verdict={s.verdict} tip={s.verdict !== 'good' ? (step.verdicts?.[s.verdict as Flaw]?.[loc] ?? null) : null} />
                </span>
                <Button variant="secondary" size="sm" onclick={() => guide.take(step, s.text)}>{m.brand_guide_take()}</Button>
              </li>
            {/each}
          </ul>
        {/if}
      </div>
    {/if}

    {#if step.good}
      <div class="flex flex-col gap-2 rounded-lg bg-card p-4 sm:p-5" data-testid="guide-test">
        {#if step.fact}
          <label class="flex cursor-pointer items-start gap-3">
            <input type="checkbox" class="mt-1 size-4 accent-(--primary)" checked={g.confirmed.includes(step.id)} disabled={!guide.canEdit} onchange={(e) => guide.confirm(step, e.currentTarget.checked)} />
            <span class="flex flex-col gap-0.5"><span>{step.good[loc]}</span><span class="text-sm text-muted-foreground">{m.brand_guide_fact_hint()}</span></span>
          </label>
        {:else}
          <p><span class="text-muted-foreground">{m.brand_guide_test()}</span> {step.good[loc]}</p>
        {/if}
        <div class="flex flex-wrap items-start justify-between gap-3" role="status" data-testid="guide-verdict">
          <p class="min-w-0 flex-1 text-sm">
            {#if checking}<span class="text-muted-foreground">{m.brand_guide_checking()}</span>
            {:else if review}<Verdict verdict={review.verdict} {tip} />
            {:else if step.judge && answerText(g, step)}<span class="text-muted-foreground">{m.brand_guide_not_checked()}</span>
            {:else}<span class="text-muted-foreground">{m.brand_guide_not_written()}</span>{/if}
          </p>
          {#if tip && step.suggest && guide.canEdit && !checking}
            <Button variant="outline" size="sm" disabled={guide.suggesting} onclick={() => void guide.suggest(step, true)} data-testid="guide-show-how">
              <WandSparkles />{guide.suggesting && guide.suggested === null ? m.brand_guide_suggesting() : m.brand_guide_show_how()}
            </Button>
          {/if}
        </div>
      </div>
    {:else if step.judge && (checking || review)}
      <p class="text-sm" role="status" data-testid="guide-verdict">
        {#if checking}<span class="text-muted-foreground">{m.brand_guide_checking()}</span>{:else if review}<Verdict verdict={review.verdict} {tip} />{/if}
      </p>
    {/if}

    {#if guide.actionError}<ErrorNotice error={guide.actionError.error} agent={guide.actionError.agent} attempted={m.brand_guide_attempted()} />{/if}

    <div class="flex flex-col gap-2 border-t border-border pt-5">
      <div class="flex flex-wrap items-center gap-2">
        {#if prev}
          <Button variant="ghost" size="lg" onclick={() => onopen(prev.id)}><ArrowLeft />{m.brand_guide_back()}</Button>
        {/if}
        {#if step.thinking}
          {#if next}<Button size="lg" onclick={() => onopen(next.id)} data-testid="guide-next">{m.brand_guide_next_to({ title: `${next.number ?? ''} ${next.title[loc]}`.trim() })}<ArrowRight /></Button>{/if}
        {:else if status === 'decided' && next}
          <Button size="lg" onclick={() => onopen(next.id)} data-testid="guide-next">{m.brand_guide_next()}<ArrowRight /></Button>
        {:else if mayDecide && status !== 'decided'}
          <Button size="lg" disabled={!isReady(g, step) || guide.deciding} onclick={decide} data-testid="guide-decide">{decideLabel}</Button>
        {/if}
        {#if !step.thinking && next && status !== 'decided' && (!mayDecide || !isReady(g, step))}
          <Button variant="ghost" size="lg" onclick={() => onopen(next.id)}>{mayDecide ? m.brand_guide_skip() : m.brand_guide_next()}</Button>
        {/if}
      </div>
      {#if step.thinking && step.feeds}
        <p class="text-sm text-muted-foreground">{m.brand_guide_feeds({ title: `${stepById(step.feeds).number} ${stepById(step.feeds).title[loc]}` })}</p>
      {/if}
      {#if guide.warned === step.id}<p class="text-sm text-muted-foreground" role="status">{m.brand_guide_decide_anyway_hint()}</p>{/if}
      {#if !step.thinking && guide.canEdit && !mayDecide && status !== 'decided'}
        <p class="text-sm text-muted-foreground">{decider ? m.brand_guide_only_decider({ name: decider.name }) : m.brand_guide_no_decider()}</p>
      {/if}
      {#if step.id === 'values' && !isReady(g, step) && filledRows(g, 'values').length > 0}
        <p class="text-sm text-muted-foreground">{m.brand_guide_values_need({ min: 3 })}</p>
      {/if}
      {#if step.check === 'canvas' && missing.length > 0}
        <p class="text-sm text-muted-foreground">{m.brand_guide_still_open({ titles: missing.map((s) => s.title[loc]).join(', ') })}</p>
      {:else if step.check === 'look' && !isReady(g, step)}
        <p class="text-sm text-muted-foreground">{m.brand_guide_rules_first()}</p>
      {/if}
      {#if last && isFinished(g)}<p class="text-sm">{m.brand_guide_finished()}</p>{/if}
    </div>
  {/if}
</section>
