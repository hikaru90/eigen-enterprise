<script lang="ts">
  import Check from '@lucide/svelte/icons/check'
  import { m } from '$lib/paraglide/messages.js'

  /** What the decision model says about one text: a sentence a person can act on, never a score. */
  let { verdict, short = false }: { verdict: string; short?: boolean } = $props()

  const FLAW: Record<string, () => string> = {
    generic: m.brand_guide_flaw_generic,
    vague: m.brand_guide_flaw_vague,
    several: m.brand_guide_flaw_several,
    inward: m.brand_guide_flaw_inward,
    off_question: m.brand_guide_flaw_off_question,
  }
</script>

{#if verdict === 'good'}
  <span class="inline-flex items-center gap-1 text-sm text-success"><Check class="size-3.5 shrink-0" aria-hidden="true" />{#if short}<span class="sr-only">{m.brand_guide_good()}</span>{:else}{m.brand_guide_good()}{/if}</span>
{:else}
  <span class="text-sm text-warning">{(FLAW[verdict] ?? (() => verdict))()}</span>
{/if}
