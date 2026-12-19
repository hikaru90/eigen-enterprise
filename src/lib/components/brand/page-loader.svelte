<script lang="ts">
  import { onMount } from 'svelte'
  import { beforeNavigate } from '$app/navigation'
  import { LogoMark } from '$lib/components/brand/logo-engine'
  import { m } from '$lib/paraglide/messages.js'

  /**
   * The page-transition loader: the animated eigenEnterprise mark, centred,
   * playing its four effects one after another on its own (spin, colour tiles,
   * dither, trading paint) while the next page loads. It waits 180ms before it
   * shows, so quick transitions never flash it, and leaves as soon as the
   * navigation completes, fails or is cancelled. A full page load (leaving the
   * app, or the update reload) never shows it. Under reduced motion it is the
   * still mark.
   */
  let el: SVGSVGElement | null = $state(null)
  let shown = $state(false)
  let mark: LogoMark | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  // The navigation the loader belongs to: an older one finishing never hides a newer one.
  let current: object = {}

  onMount(() => {
    if (!el) return
    mark = new LogoMark(el)
    return () => {
      clearTimeout(timer)
      mark?.destroy()
      mark = null
    }
  })

  beforeNavigate((nav) => {
    if (nav.willUnload || !nav.to) return
    const token = (current = {})
    clearTimeout(timer)
    timer = setTimeout(() => {
      shown = true
      mark?.loop()
    }, 180)
    const done = () => {
      if (token !== current) return
      clearTimeout(timer)
      if (!shown) return
      shown = false
      mark?.endLoop()
    }
    nav.complete.then(done, done)
  })
</script>

<div
  class="pointer-events-none fixed top-1/2 left-1/2 z-[200] grid size-[88px] place-items-center rounded-[22px] bg-background/80 text-foreground ring-1 ring-border backdrop-blur-md transition-[opacity,scale] duration-200 ease-out -translate-x-1/2 -translate-y-1/2 {shown
    ? 'scale-100 opacity-100'
    : 'scale-95 opacity-0'}"
  role="status"
  data-testid="page-loader"
>
  <svg bind:this={el} class="size-[52px] overflow-visible" viewBox="0 0 8 8" aria-hidden="true"></svg>
  {#if shown}<span class="sr-only">{m.graph_loading()}</span>{/if}
</div>
