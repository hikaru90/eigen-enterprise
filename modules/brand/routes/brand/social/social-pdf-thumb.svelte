<script lang="ts">
  import { onMount } from 'svelte'
  import type { PdfThumbnail } from './social-pdf'

  /**
   * A PDF post's thumbnail: page 1, drawn client-side once mounted. While it
   * draws, and when it can't be drawn (the reason in the tooltip), the tile
   * says "PDF".
   */
  let { url, render }: { url: string; render: PdfThumbnail } = $props()

  let src = $state<string | null>(null)
  let failed = $state<string | null>(null)

  onMount(() => {
    let alive = true
    render(url).then(
      (image) => {
        if (alive) src = image
      },
      (err: unknown) => {
        if (alive) failed = err instanceof Error ? err.message : String(err)
      },
    )
    return () => {
      alive = false
    }
  })
</script>

{#if src}
  <img class="size-full object-cover object-top" {src} alt="" data-testid="social-pdf-thumb" />
{:else}
  <span class="text-xs text-muted-foreground" title={failed ?? undefined}>PDF</span>
{/if}
