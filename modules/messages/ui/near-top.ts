/**
 * Infinite scroll upward (wish 8bbc0bb1): a Svelte action on a sentinel at the top of the
 * message log. While the sentinel is in view (within `margin` of the log's top), it asks for
 * the next older page; `load` resolves true when a page came in, and the action asks again only
 * while the sentinel is still visible afterwards (a short history fills the screen) — false
 * (nothing loaded, or a failure the page already shows) stops until the sentinel re-enters.
 */
export type NearTopParams = { root: HTMLElement | null; load: () => Promise<boolean>; margin?: number }

export function nearTop(node: HTMLElement, params: NearTopParams) {
  let current = params
  let visible = false
  let busy = false
  let destroyed = false

  async function pull() {
    if (busy) return
    busy = true
    try {
      while (visible && !destroyed) {
        if (!(await current.load())) break
      }
    } finally {
      busy = false
    }
  }

  const io = new IntersectionObserver(
    (entries) => {
      const last = entries.at(-1)
      if (!last) return
      visible = last.isIntersecting
      if (visible) void pull()
    },
    { root: params.root, rootMargin: `${params.margin ?? 200}px 0px 0px 0px` },
  )
  io.observe(node)

  return {
    update(next: NearTopParams) {
      current = next
    },
    destroy() {
      destroyed = true
      io.disconnect()
    },
  }
}
