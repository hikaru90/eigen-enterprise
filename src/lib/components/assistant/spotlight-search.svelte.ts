import type { QuickSearchEntry } from '$lib/kernel/search-tools'
import { m } from '$lib/paraglide/messages.js'

/**
 * The spotlight's quick search (wish b932e322): as the person types, search.quick
 * (GET /api/search) answers with the features, modules and people that match. Nothing is
 * picked until an arrow key picks one, so Enter keeps asking the assistant by default.
 * A failed search says so in the list (never a silent empty one).
 */
const DEBOUNCE_MS = 120

export class SpotlightSearch {
  results = $state<QuickSearchEntry[]>([])
  /** The picked result's index; -1 = none (Enter asks the assistant). */
  selected = $state(-1)
  error = $state<string | null>(null)

  #timer: ReturnType<typeof setTimeout> | null = null
  #inflight: AbortController | null = null

  get picked(): QuickSearchEntry | null {
    return this.results[this.selected] ?? null
  }

  /** The field's text changed: search for it shortly (an empty field clears the list). */
  input(text: string): void {
    this.#cancel()
    const query = text.trim()
    if (query === '') {
      this.clear()
      return
    }
    this.#timer = setTimeout(() => void this.#run(query), DEBOUNCE_MS)
  }

  /** ArrowDown (+1) / ArrowUp (-1); wraps, and up from the first result picks none again. */
  move(delta: 1 | -1): void {
    const n = this.results.length
    if (n === 0) return
    const next = this.selected + delta
    this.selected = next < -1 ? n - 1 : next >= n ? -1 : next
  }

  /** ↑/↓ in the field pick a result; false leaves the key to the field (no results, several lines). */
  arrow(event: KeyboardEvent, text: string): boolean {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return false
    if (this.results.length === 0 || text.includes('\n')) return false
    event.preventDefault()
    this.move(event.key === 'ArrowDown' ? 1 : -1)
    return true
  }

  clear(): void {
    this.#cancel()
    this.results = []
    this.selected = -1
    this.error = null
  }

  #cancel(): void {
    if (this.#timer) clearTimeout(this.#timer)
    this.#timer = null
    this.#inflight?.abort()
    this.#inflight = null
  }

  async #run(query: string): Promise<void> {
    const ctrl = new AbortController()
    this.#inflight = ctrl
    try {
      const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`, { signal: ctrl.signal })
      const body = (await res.json()) as { results?: QuickSearchEntry[]; error?: string }
      if (ctrl.signal.aborted) return
      if (!res.ok || !body.results) throw new Error(body.error ?? m.chat_search_failed({ status: res.status }))
      this.results = body.results
      this.selected = -1
      this.error = null
    } catch (err) {
      if (ctrl.signal.aborted) return
      this.results = []
      this.selected = -1
      this.error = err instanceof Error ? err.message : String(err)
    } finally {
      if (this.#inflight === ctrl) this.#inflight = null
    }
  }
}
