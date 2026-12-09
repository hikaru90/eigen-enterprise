<script lang="ts">
  import type { GuideState } from '../../../guide/guide-state.svelte'
  import type { Field, Step } from '../../../guide/steps'
  import GuideArea from '../guide-area.svelte'

  /** 2.1 (workbook page 6): the line from now to fifteen years, then aspiration and ideal below it. */
  let { guide, step }: { guide: GuideState; step: Step } = $props()

  const loc = $derived(guide.locale)
  const field = (id: string) => step.fields.find((f) => f.id === id) as Field
  const POINTS = ['now', 'later', 'y10', 'y15']
</script>

<div class="flex flex-col gap-14">
  <ol class="grid gap-0 lg:grid-cols-4" data-testid="guide-timeline">
    {#each POINTS as id, i (id)}
      <li class="relative flex min-w-0 gap-4 lg:flex-col lg:gap-0">
        <!-- The axis: across on wide screens, down the left on a phone. -->
        <span class="relative w-4 shrink-0 lg:hidden" aria-hidden="true">
          <span class="absolute top-0 left-1/2 h-full border-l-[1.5px] border-foreground/60 {i === 0 ? 'top-3' : ''} {i === POINTS.length - 1 ? 'h-3' : ''}"></span>
          <span class="absolute top-3 left-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground"></span>
        </span>
        <div class="flex min-w-0 flex-1 flex-col pb-8 lg:pb-0">
          <span class="text-[1.0625rem] font-semibold lg:text-center">{field(id).label[loc]}</span>
          <span class="relative mt-4 hidden h-9 lg:block" aria-hidden="true">
            <span class="absolute inset-x-0 top-1/2 border-t-[1.5px] border-foreground/60"></span>
            <span class="absolute top-0 left-1/2 h-full border-l-[1.5px] border-foreground/60"></span>
          </span>
          <GuideArea {guide} {id} label={field(id).label[loc]} rows={5} class="mt-2 text-sm leading-relaxed lg:mt-4 lg:pr-5" />
        </div>
      </li>
    {/each}
  </ol>

  <div class="grid gap-10 md:grid-cols-2 md:gap-12">
    {#each ['aspiration', 'ideal'] as id (id)}
      <div class="flex flex-col gap-1.5">
        <span class="text-xs font-semibold tracking-[0.08em] uppercase">{field(id).label[loc]}</span>
        <span class="text-sm text-muted-foreground">{field(id).hint?.[loc]}</span>
        <GuideArea {guide} {id} label={field(id).label[loc]} rows={4} class="ruled-paper mt-1 text-[1.0625rem]" />
      </div>
    {/each}
  </div>
</div>
