<script lang="ts">
  import type { GuideState } from '../../../guide/guide-state.svelte'
  import { m } from '$lib/paraglide/messages.js'
  import type { Field, Step } from '../../../guide/steps'
  import RuledLines from '../ruled-lines.svelte'

  /** 3.1 (workbook page 8): negative and positive, experiences and feelings, as a cross of four lists. */
  let { guide, step }: { guide: GuideState; step: Step } = $props()

  const loc = $derived(guide.locale)
  const lines = (id: string) => step.fields.find((f) => f.id === id) as Field & { type: 'lines' }
</script>

{#snippet head(text: string, extra = '')}<span class="text-[1.0625rem] font-semibold {extra}">{text}</span>{/snippet}
{#snippet side(text: string)}<span class="rotate-180 self-center text-[1.0625rem] font-semibold [writing-mode:vertical-rl]">{text}</span>{/snippet}

<!-- Wide: the cross. -->
<div class="hidden grid-cols-[2.5rem_minmax(0,1fr)_minmax(0,1fr)] md:grid" data-testid="guide-feelings">
  <span></span>
  <div class="border-r-[1.5px] border-foreground/70 pb-5 text-center">{@render head(m.brand_guide_negative())}</div>
  <div class="pb-5 text-center">{@render head(m.brand_guide_positive())}</div>

  {@render side(m.brand_guide_experiences())}
  <div class="border-r-[1.5px] border-b-[1.5px] border-foreground/70 px-6 pb-8"><RuledLines {guide} field={lines('expNeg')} dense bullets minLines={4} /></div>
  <div class="border-b-[1.5px] border-foreground/70 px-6 pb-8"><RuledLines {guide} field={lines('expPos')} dense bullets minLines={4} /></div>

  {@render side(m.brand_guide_feelings())}
  <div class="min-h-56 border-r-[1.5px] border-foreground/70 px-6 pt-6"><RuledLines {guide} field={lines('feelNeg')} dense bullets minLines={4} /></div>
  <div class="min-h-56 px-6 pt-6"><RuledLines {guide} field={lines('feelPos')} dense bullets minLines={4} /></div>
</div>

<!-- Phone: the four lists one under the other. -->
<div class="flex flex-col gap-8 md:hidden">
  {#each ['expNeg', 'expPos', 'feelNeg', 'feelPos'] as id (id)}
    <div class="flex flex-col gap-1">
      {@render head(lines(id).label[loc], 'text-base')}
      <RuledLines {guide} field={lines(id)} dense bullets minLines={4} />
    </div>
  {/each}
</div>
