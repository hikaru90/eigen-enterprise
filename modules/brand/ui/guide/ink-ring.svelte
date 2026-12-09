<script lang="ts">
  /**
   * A ring drawn around a word, as if circled with a pen (plan §3: circling looks like circling).
   * on = circled; ghost = what the example company would circle; hint = what the decision model
   * found in your answers (a suggestion to circle, never circled for you).
   */
  let { variant = 'on', wide = false }: { variant?: 'on' | 'ghost' | 'hint'; /** A block of several lines: the ring keeps more room. */ wide?: boolean } = $props()
</script>

<svg class="pointer-events-none absolute overflow-visible {wide ? '-inset-x-4 -inset-y-3 h-[calc(100%+1.5rem)] w-[calc(100%+2rem)]' : '-inset-x-2.5 -inset-y-1.5 h-[calc(100%+0.75rem)] w-[calc(100%+1.25rem)]'}" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true">
  <path
    d={wide ? 'M14 4C40 2.5 70 2.5 88 4 96 5 98.5 10 98 20 97.5 31 95 36 86 37 62 38.5 36 38.5 14 37 5 36 2 31 2 20 2 10 5 5 16 4.5 24 4 34 3.5 44 3.8' : 'M60 3.5C84 3 98.5 10 97 21.5 95.5 32.5 74 38 49 37.2 23 36.5 2.8 30.5 3 19.5 3.2 9.5 21 3.4 43 3.2 52 3.1 61 4.4 71 7.5'}
    fill="none"
    vector-effect="non-scaling-stroke"
    stroke-linecap="round"
    class={variant === 'on' ? 'stroke-[var(--guide-ink)] [stroke-width:2.25]' : variant === 'hint' ? 'stroke-[var(--guide-ink)] [stroke-dasharray:1_4] [stroke-width:2.25]' : 'stroke-foreground/30 [stroke-dasharray:4_4] [stroke-width:1.5]'}
  />
</svg>
