<script lang="ts">
  import type { Snippet } from 'svelte'
  import InkRing from './ink-ring.svelte'

  /** A word or a cell on a list that can be circled, like on paper. */
  let {
    picked,
    ghost = false,
    hint = false,
    wide = false,
    disabled = false,
    class: className = '',
    onclick,
    children,
  }: { picked: boolean; ghost?: boolean; hint?: boolean; wide?: boolean; disabled?: boolean; class?: string; onclick: () => void; children: Snippet } = $props()
</script>

<button
  type="button"
  aria-pressed={picked}
  disabled={disabled && !picked}
  class="relative inline-flex max-w-full rounded-full text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden enabled:hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40 {picked ? 'font-medium text-foreground' : ''} {className}"
  {onclick}
>
  {@render children()}
  {#if picked}<InkRing {wide} />{:else if hint}<InkRing variant="hint" {wide} />{:else if ghost}<InkRing variant="ghost" {wide} />{/if}
</button>
