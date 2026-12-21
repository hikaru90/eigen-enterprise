import { browser } from '$app/environment'

/**
 * An official module's page brings its own stylesheets (the island's `css`: the utilities its markup
 * uses that the core's CSS has not). IslandHost links them in `<svelte:head>`, but a stylesheet a
 * script adds does not hold up the paint: on a first visit in the tab the page showed unstyled for a
 * moment and then jumped into shape (owner wish 2026-12-21: no pop-ins, no layout shifts).
 *
 * So the page's load (each island route's `+page.ts`, {@link withIslandStyles}) waits until they are
 * in: each is linked once into the document's head and stays (utilities only — harmless on other
 * pages, and a revisit needs nothing). A hover preload runs the load, so the click usually finds
 * them in. A stylesheet that fails is said loudly; the page still shows (the island's own link
 * tries again).
 */

export type StyleDoc = Pick<Document, 'createElement' | 'head' | 'querySelectorAll'>

export class IslandStyles {
  #ready = new Map<string, Promise<void>>()
  #doc: () => StyleDoc

  constructor(doc: () => StyleDoc) {
    this.#doc = doc
  }

  /** Resolves once every one of `hrefs` is a loaded stylesheet of the document. */
  ready(hrefs: readonly string[]): Promise<void> {
    return Promise.all(hrefs.map((href) => this.#one(href))).then(() => undefined)
  }

  #one(href: string): Promise<void> {
    const known = this.#ready.get(href)
    if (known) return known
    const doc = this.#doc()
    // Already in and loaded (the server render linked it on the first page load).
    const present = [...doc.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].some(
      (link) => link.getAttribute('href') === href && link.sheet !== null,
    )
    const ready = present
      ? Promise.resolve()
      : new Promise<void>((resolve) => {
          const link = doc.createElement('link')
          link.rel = 'stylesheet'
          link.href = href
          link.setAttribute('data-island-style', '')
          link.addEventListener('load', () => resolve())
          link.addEventListener('error', () => {
            console.error(`[islands] the module stylesheet ${href} did not load; the page shows without it`)
            this.#ready.delete(href)
            link.remove()
            resolve()
          })
          doc.head.append(link)
        })
    this.#ready.set(href, ready)
    return ready
  }
}

const islandStyles = new IslandStyles(() => document)

/** An island page's load: its data, once the island's stylesheets are in (browser only). */
export async function withIslandStyles<D extends { island?: { css: readonly string[] } | null }>(data: D): Promise<D> {
  if (browser && data.island) await islandStyles.ready(data.island.css)
  return data
}
