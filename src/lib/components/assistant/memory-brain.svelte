<script lang="ts">
  import type { MemorySave } from './assistant-chat.svelte'
  import Brain from '@lucide/svelte/icons/brain'
  import { resolve } from '$app/paths'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * The company brain's mark in the Ask pill (wish 390d1756): a brain, not a star. Every memory
   * the chat saves (the brain's memory.capture_thought, or the proactive capture of what the
   * person said) floats a small "+1" off it — keyed by the save, so each one plays once. With
   * reduced motion the "+1" only fades, it does not move.
   * The mark is the door to the company brain's own pages (wish b3333130): clicking it opens
   * "Company brain" (What the brain knows, at /m/memory/capture, with links to its sub-pages) —
   * a tab of the Company page since 2026-12-04 (owner), so the sidebar shows Company, not Projects.
   */
  let { saved, active = false }: { saved: MemorySave | null; active?: boolean } = $props()
</script>

<a
  href={resolve('/m/memory/capture')}
  class="relative inline-flex shrink-0 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
  aria-label={m.brain_open()}
  title={m.brain_open()}
  data-testid="assistant-bar-brain-link"
>
  <span
    class={['mark mark-yellow rounded-full', active ? 'size-10' : 'size-8']}
    aria-hidden="true"
    data-testid="assistant-bar-spark"
  >
    <Brain class={active ? 'size-5' : 'size-4'} strokeWidth={2} data-testid="assistant-bar-brain" />
  </span>
  {#if saved}
    {#key saved.id}
      <span class="memory-plus-one" aria-hidden="true" data-testid="memory-plus-one">+1</span>
    {/key}
  {/if}
</a>

<style>
  .memory-plus-one {
    position: absolute;
    top: -0.25rem;
    right: -0.5rem;
    font-size: 0.8125rem;
    font-weight: 600;
    line-height: 1;
    color: var(--foreground);
    pointer-events: none;
    opacity: 0;
    animation: memory-plus-one 1.4s ease-out forwards;
  }
  @keyframes memory-plus-one {
    0% {
      opacity: 0;
      transform: translateY(2px);
    }
    20% {
      opacity: 1;
    }
    100% {
      opacity: 0;
      transform: translateY(-10px);
    }
  }
  @keyframes memory-plus-one-still {
    0%,
    70% {
      opacity: 1;
    }
    100% {
      opacity: 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .memory-plus-one {
      animation-name: memory-plus-one-still;
    }
  }
</style>
