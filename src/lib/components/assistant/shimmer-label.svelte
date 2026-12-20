<script lang="ts">
  /**
   * A step's name in muted type with a darker letter walking across it and dots counting up
   * after it (owner, 2026-12-19; the brain mark's companion). Pure CSS. With reduced motion
   * it is plain text with an ellipsis.
   */
  let { text, class: className = '', testid }: { text: string; class?: string; testid?: string } = $props()

  /** One letter's turn in ms; a short rest after the last letter. */
  const STEP_MS = 70
  const chars = $derived([...text])
  const cycleMs = $derived(chars.length * STEP_MS + 700)
</script>

<span class="shimmer {className}" style:--cycle="{cycleMs}ms" data-testid={testid}>
  <span class="sr-only">{text}</span>
  <span aria-hidden="true">
    {#each chars as ch, i (i)}<span class="ch" style:animation-delay="{i * STEP_MS}ms">{ch}</span>{/each}<span
      class="dots"
    ></span>
  </span>
</span>

<style>
  .shimmer {
    color: var(--muted-foreground);
    white-space: pre;
  }
  .ch {
    animation: shimmer-letter var(--cycle) linear infinite;
  }
  @keyframes shimmer-letter {
    0%,
    6% {
      color: var(--foreground);
    }
    14%,
    100% {
      color: var(--muted-foreground);
    }
  }
  .dots {
    display: inline-block;
    width: 1.5ch;
  }
  .dots::after {
    content: '';
    animation: shimmer-dots 1.2s steps(1, end) infinite;
  }
  @keyframes shimmer-dots {
    0% {
      content: '';
    }
    25% {
      content: '.';
    }
    50% {
      content: '..';
    }
    75% {
      content: '...';
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .ch,
    .dots::after {
      animation: none;
    }
    .dots::after {
      content: '…';
    }
  }
</style>
