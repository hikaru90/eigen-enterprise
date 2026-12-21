<script lang="ts">
  import { IDLE_MS, type LiveCursors } from './live-cursors.svelte'

  /**
   * The others' cursors over the page (live-cursors.svelte.ts). Sits at the top of the scrolled
   * content: x is a share of the content's width, y pixels down the content, so a cursor stays on
   * the thing it points at while either person scrolls. Never takes a click.
   */
  let { cursors }: { cursors: LiveCursors } = $props()
  let width = $state(0)
</script>

<div
  class="pointer-events-none absolute inset-x-0 top-0 z-40 h-0"
  bind:clientWidth={width}
  aria-hidden="true"
  data-testid="live-cursors"
>
  {#each cursors.cursors as c (c.userId)}
    <div
      class="absolute top-0 left-0 transition-[transform,opacity] duration-100 ease-linear motion-reduce:transition-opacity"
      style="transform: translate({c.x * width}px, {c.y}px); opacity: {cursors.now - c.at > IDLE_MS ? 0 : 1};"
      data-testid="live-cursor-{c.userId}"
    >
      <svg width="16" height="16" viewBox="0 0 16 16" class="drop-shadow-sm">
        <path d="M1.5 1.5 L1.5 13 L4.8 10 L7.2 15 L9.2 14.1 L6.9 9.2 L11.5 9.2 Z" fill={c.color} stroke="white" stroke-width="1.2" stroke-linejoin="round" />
      </svg>
      <span
        class="absolute top-3.5 {c.x > 0.8 ? 'right-1' : 'left-3'} rounded-full px-2 py-0.5 text-xs leading-4 font-medium whitespace-nowrap text-white shadow-sm"
        style="background-color: {c.color};">{c.name}</span
      >
    </div>
  {/each}
</div>
