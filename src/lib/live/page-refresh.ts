import { ALL_TOPICS } from './wire'

/**
 * Reads the open page again when the live channel says its data changed, without getting in the
 * person's way. SvelteKit's `invalidate` cancels a navigation that is under way (a click would be
 * lost) and empties `page.state` (an open shallow dialog would close), so a refresh waits until
 * neither is the case; call `settled` when one of them ends. Signals meanwhile become one refresh.
 */
export type PageRefreshDeps = {
  /** The topic whose changes the open page shows; null: none. Asked when the refresh runs. */
  topic: () => string | null
  /** A navigation is under way or a shallow entry is open. */
  busy: () => boolean
  refresh: (topic: string) => Promise<void>
}

export class PageRefresh {
  readonly #deps: PageRefreshDeps
  readonly #pending = new Set<string>()
  #running = false

  constructor(deps: PageRefreshDeps) {
    this.#deps = deps
  }

  async changed(topics: ReadonlySet<string>): Promise<void> {
    for (const t of topics) this.#pending.add(t)
    await this.settled()
  }

  async settled(): Promise<void> {
    if (this.#running) return
    this.#running = true
    try {
      while (this.#pending.size > 0 && !this.#deps.busy()) {
        const topic = this.#deps.topic()
        const mine = topic !== null && (this.#pending.has(topic) || this.#pending.has(ALL_TOPICS))
        // A page opened after a change read it already: nothing else is worth keeping.
        this.#pending.clear()
        if (mine) await this.#deps.refresh(topic)
      }
    } finally {
      this.#running = false
    }
  }
}
