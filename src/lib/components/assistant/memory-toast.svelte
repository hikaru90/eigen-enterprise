<script lang="ts">
  import type { MemorySave } from './assistant-chat.svelte'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * "Saved to memory" (wish 390d1756): a quiet line under the Ask pill each time the chat saves
   * a memory, with the gist of what was saved. It fades on its own (the animation's end hides
   * it); a newer save replaces it. Announced politely to screen readers.
   */
  let { saved }: { saved: MemorySave | null } = $props()
  let dismissed = $state<number | null>(null)
</script>

{#if saved && dismissed !== saved.id}
  {#key saved.id}
    <div
      role="status"
      class="memory-toast mt-1 flex max-w-sm items-baseline gap-2 rounded-full bg-card px-3 py-1.5 text-xs shadow-md"
      data-testid="memory-toast"
      onanimationend={() => (dismissed = saved.id)}
    >
      <span class="shrink-0 font-medium text-foreground">{m.brain_saved_to_memory()}</span>
      {#if saved.gist}
        <span class="min-w-0 truncate text-muted-foreground" data-testid="memory-toast-gist">{saved.gist}</span>
      {/if}
    </div>
  {/key}
{/if}

<style>
  .memory-toast {
    animation: memory-toast 4s ease-out forwards;
  }
  @keyframes memory-toast {
    0% {
      opacity: 0;
      transform: translateY(-2px);
    }
    8%,
    85% {
      opacity: 1;
      transform: none;
    }
    100% {
      opacity: 0;
    }
  }
  @keyframes memory-toast-still {
    0%,
    85% {
      opacity: 1;
    }
    100% {
      opacity: 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .memory-toast {
      animation-name: memory-toast-still;
    }
  }
</style>
