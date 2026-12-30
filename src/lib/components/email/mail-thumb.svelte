<script lang="ts">
  /**
   * An email (or one of its sections) as a small picture: the real HTML in a frame that runs nothing, scaled to the
   * room it has and loaded when it comes into view. `ratio` cuts it to a tile; without one the tile is as tall as
   * what it shows, at most `maxHeight`.
   */
  let {
    html,
    src,
    width = 700,
    ratio,
    maxHeight = 220,
    minHeight = 32,
    class: className = '',
  }: {
    /** The document to show, or `src`: an address that answers it. */
    html?: string
    src?: string
    /** How wide the email is laid out before it is scaled. */
    width?: number
    ratio?: '4/5' | '1/1'
    maxHeight?: number
    minHeight?: number
    class?: string
  } = $props()

  let seen = $state(false)
  let room = $state(0)
  let content = $state(0)
  let frame = $state<HTMLIFrameElement | null>(null)
  const scale = $derived(room > 0 ? room / width : 0)
  const height = $derived(Math.min(maxHeight, Math.max(minHeight, content * scale)))

  let loaded = $state<string | null>(null)
  async function load(address: string) {
    const res = await fetch(address).catch(() => null)
    if (res?.ok) loaded = await res.text()
  }
  function whenSeen(node: HTMLElement) {
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return
        seen = true
        io.disconnect()
        if (html === undefined && src) void load(src)
      },
      { rootMargin: '300px' },
    )
    io.observe(node)
    return () => io.disconnect()
  }
  function measure() {
    const body = frame?.contentDocument?.body
    if (!body) return
    const read = () => (content = Math.ceil(body.getBoundingClientRect().height))
    read()
    // Pictures and fonts arrive after the page.
    for (const img of body.querySelectorAll('img')) if (!img.complete) img.addEventListener('load', read, { once: true })
    void frame?.contentDocument?.fonts?.ready.then(read)
  }
</script>

<span
  {@attach whenSeen}
  bind:clientWidth={room}
  class="relative block w-full overflow-hidden {className}"
  style:aspect-ratio={ratio}
  style:height={ratio ? undefined : `${content > 0 ? height : minHeight * 2}px`}
  aria-hidden="true"
  data-slot="mail-thumb"
>
  {#if seen && scale > 0 && (html ?? loaded) !== null}
    <!-- allow-same-origin only to measure it: no script runs in the frame. -->
    <iframe
      bind:this={frame}
      title=""
      tabindex="-1"
      sandbox="allow-same-origin"
      srcdoc={html ?? loaded}
      onload={measure}
      class="pointer-events-none absolute top-0 left-0 origin-top-left border-0"
      style:width={`${width}px`}
      style:height={`${ratio === '1/1' ? width : ratio === '4/5' ? width * 1.25 : Math.max(content, 40)}px`}
      style:transform={`scale(${scale})`}
    ></iframe>
  {/if}
</span>
