<script lang="ts">
  import type { GuideState } from '../../../guide/guide-state.svelte'
  import type { Field, Step } from '../../../guide/steps'
  import GuideArea from '../guide-area.svelte'
  import RuledLines from '../ruled-lines.svelte'

  /**
   * 1.1 (workbook page 2): Contribution and Impact on the left, the golden circle on the right.
   * WHAT on the outer ring, HOW on the middle one, WHY in the centre; what people say about you
   * today sits in the WHAT ring, under the other two. On a phone the rings are nested boxes.
   */
  let { guide, step }: { guide: GuideState; step: Step } = $props()

  const loc = $derived(guide.locale)
  const field = (id: string) => step.fields.find((f) => f.id === id) as Field
  const contributions = $derived(field('contributions') as Field & { type: 'lines' })
  const label = (id: string) => field(id).label[loc]
</script>

{#snippet cap(text: string, extra = '')}
  <span class="text-xs font-semibold tracking-[0.08em] uppercase {extra}">{text}</span>
{/snippet}

<div class="flex flex-col gap-10 lg:flex-row lg:items-start lg:gap-10">
  <div class="flex w-full flex-col gap-8 lg:w-80 lg:shrink-0 lg:pt-6">
    <div class="flex flex-col gap-2">
      {@render cap(label('contributions'))}
      <p class="text-sm text-muted-foreground">{field('contributions').hint?.[loc]}</p>
      <RuledLines {guide} field={contributions} minLines={3} />
    </div>
    <div class="flex flex-col gap-2">
      {@render cap(label('impactNote'))}
      <p class="text-sm text-muted-foreground">{field('impactNote').hint?.[loc]}</p>
      <GuideArea {guide} id="impactNote" label={label('impactNote')} rows={4} class="ruled-paper leading-7" />
    </div>
  </div>

  <!-- The circle (sm and up). Positions are shares of the 450-unit drawing, so it scales. -->
  <div class="relative mx-auto hidden aspect-square w-full max-w-[34rem] sm:block lg:mx-0 lg:flex-1" data-testid="guide-golden">
    <svg viewBox="0 0 450 450" class="absolute inset-0 size-full overflow-visible" aria-hidden="true">
      <circle cx="225" cy="225" r="223" class="fill-none stroke-foreground/80" stroke-width="1.5" />
      <circle cx="225" cy="234" r="150" class="fill-none stroke-foreground/80" stroke-width="1.5" />
      <circle cx="225" cy="292" r="76" class="fill-none stroke-foreground/80" stroke-width="1.5" />
    </svg>
    <div class="absolute inset-x-0 top-[2.2%] text-center">{@render cap(label('what'))}</div>
    <div class="absolute top-[7.6%] left-[25%] w-[50%]">
      <GuideArea {guide} id="what" label={label('what')} rows={3} grow={false} class="text-center text-[0.8125rem] leading-snug" />
    </div>
    <div class="absolute inset-x-0 top-[20.5%] text-center">{@render cap(label('how'))}</div>
    <div class="absolute top-[26.4%] left-[29%] w-[42%]">
      <GuideArea {guide} id="how" label={label('how')} rows={5} grow={false} class="text-center text-[0.8125rem] leading-snug" />
    </div>
    <div class="absolute inset-x-0 top-[51.5%] text-center">{@render cap(label('why'))}</div>
    <div class="absolute top-[56.4%] left-[35.5%] w-[29%]">
      <GuideArea {guide} id="why" label={label('why')} rows={6} grow={false} class="text-center text-[0.8125rem] leading-snug" />
    </div>
    <div class="absolute top-[86.2%] left-[25%] w-[50%] text-center">
      <span class="block text-[0.6875rem] text-muted-foreground">{label('known')}</span>
      <GuideArea {guide} id="known" label={label('known')} rows={2} grow={false} class="text-center text-xs leading-snug italic" />
    </div>
  </div>

  <!-- On a phone: the same rings as nested boxes. -->
  <div class="flex flex-col gap-3 rounded-[2rem] border-[1.5px] border-foreground/80 p-4 sm:hidden">
    {@render cap(label('what'), 'text-center')}
    <GuideArea {guide} id="what" label={label('what')} rows={3} class="text-sm" />
    <div class="flex flex-col gap-3 rounded-[1.75rem] border-[1.5px] border-foreground/80 p-4">
      {@render cap(label('how'), 'text-center')}
      <GuideArea {guide} id="how" label={label('how')} rows={3} class="text-sm" />
      <div class="flex flex-col gap-3 rounded-[1.5rem] border-[1.5px] border-foreground/80 p-4">
        {@render cap(label('why'), 'text-center')}
        <GuideArea {guide} id="why" label={label('why')} rows={3} class="text-sm" />
      </div>
    </div>
    <span class="pt-1 text-xs text-muted-foreground">{label('known')}</span>
    <GuideArea {guide} id="known" label={label('known')} rows={2} class="text-sm italic" />
  </div>
</div>
