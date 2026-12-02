<script lang="ts" module>
  /**
   * INTEGRATION POINT (wish 57d4249f × stream M): the dashboard's Company brain section takes
   * patterns and lightning questions ported from eigenMesh. Stream M exposes the reads
   * `memory.patterns` and `memory.lightning_next` plus their own components; the orchestrator
   * loads them in `src/routes/(nucleus)/+page.server.ts` (as the person, through the registry),
   * passes them to Dashboard's `brain` prop and renders M's components in the snippets below.
   * The shapes here are deliberately loose: they are M's to define.
   */
  export type BrainSlotData = {
    /** memory.patterns (stream M). */
    patterns?: unknown
    /** memory.lightning_next (stream M). */
    lightning?: unknown
  }
</script>

<script lang="ts">
  import type { Snippet } from 'svelte'

  /** Renders nothing when no data is passed (the brain section then shows only what else it holds). */
  let {
    data = null,
    patterns,
    lightning,
  }: {
    data?: BrainSlotData | null
    /** M's patterns component, given the patterns read. */
    patterns?: Snippet<[unknown]>
    /** M's lightning-question component, given the next question. */
    lightning?: Snippet<[unknown]>
  } = $props()
</script>

{#if data && (data.patterns != null || data.lightning != null)}
  <div class="flex flex-col gap-3" data-testid="dashboard-brain-slot">
    {#if data.lightning != null && lightning}{@render lightning(data.lightning)}{/if}
    {#if data.patterns != null && patterns}{@render patterns(data.patterns)}{/if}
  </div>
{/if}
