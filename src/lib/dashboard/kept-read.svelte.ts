/**
 * One JSON read kept in the browser (owner wish 2026-12-21: "pages should be preloaded … no pop-ins,
 * no layout shifts"). The dashboard's own data has its cache (dashboard-cache.svelte.ts); the parts
 * that read on their own after the page is in — the greeting line, the company at a glance, the
 * lightning question, brain patterns — keep their last answer here, so coming back shows it at once
 * instead of a "Loading…" line that the content then pushes away.
 *
 * - `ensure` reads when due: nothing kept, the last read failed, or what is kept is older than
 *   {@link KEPT_FRESH_MS}; it joins a read already running.
 * - `refresh` reads now (Try again). What is kept stays shown while it runs.
 * - `keep` / `fail` take the answer of a write the caller made itself (a lightning answer returns
 *   the next card), so the kept value is never older than what the person just did.
 *
 * A component without a shared one makes its own (nothing kept between mounts, as before).
 */

/** How long a kept answer counts as current: within it, showing it again reads nothing. */
export const KEPT_FRESH_MS = 30_000

/** A failed read: the server's own words when it gave them (`{ error }`), and what failed, for whoever looks. */
export type KeptFailure = { said: string | null; detail: string }

export type KeptReadDeps = {
  fetch: typeof globalThis.fetch
  now: () => number
}

/** The browser's fetch, looked up on each call (tests stub the global). */
export const browserReadDeps: KeptReadDeps = {
  fetch: (input, init) => globalThis.fetch(input, init),
  now: () => Date.now(),
}

/** The answer of a JSON endpoint as a kept value, or why it is not one (`{ error }` or a non-2xx status). */
export async function readJson<T>(res: Response, what: string): Promise<{ value: T } | { failure: KeptFailure }> {
  const body = (await res.json().catch(() => null)) as unknown
  const said = body !== null && typeof body === 'object' && 'error' in body ? (body as { error?: unknown }).error : undefined
  if (!res.ok || body === null || said !== undefined) {
    return {
      failure: {
        said: typeof said === 'string' && said.trim() ? said : null,
        detail: `${what} answered ${res.status}${typeof said === 'string' ? `: ${said}` : ''}`,
      },
    }
  }
  return { value: body as T }
}

export class KeptRead<T> {
  /** The kept answer: null until the first read landed. */
  value = $state<T | null>(null)
  /** The last read (or write) failed: shown instead of the kept value until the next one succeeds. */
  error = $state<KeptFailure | null>(null)
  /** A read is running. */
  loading = $state(false)

  readonly url: string
  #deps: KeptReadDeps
  #readAt = 0
  /** Every read gets a number; only the newest one's answer lands. */
  #seq = 0
  #inflight: Promise<void> | null = null

  constructor(url: string, deps: KeptReadDeps = browserReadDeps, initial: T | null = null) {
    this.url = url
    this.#deps = deps
    if (initial !== null) {
      this.value = initial
      this.#readAt = deps.now()
    }
  }

  /** Whether a read is due: nothing kept, the last one failed, or what is kept is no longer current. */
  get due(): boolean {
    return this.value === null || this.error !== null || this.#deps.now() - this.#readAt >= KEPT_FRESH_MS
  }

  /** Read when due; joins a read already running. */
  ensure(): Promise<void> {
    if (this.#inflight) return this.#inflight
    if (!this.due) return Promise.resolve()
    return this.refresh()
  }

  /** Read now, whatever is kept. A failure shown so far gives way to the read (Try again). */
  refresh(): Promise<void> {
    const seq = ++this.#seq
    this.loading = true
    this.error = null
    const read = this.#read(seq)
    this.#inflight = read
    return read
  }

  /** The page brought the value along: kept, unless something is kept already (that one is read again when due). */
  seed(value: T): void {
    if (this.value === null) this.keep(value)
  }

  /** A write answered with the new value: keep it (a read still running must not overwrite it). */
  keep(value: T): void {
    this.#settle()
    this.value = value
    this.#readAt = this.#deps.now()
    this.error = null
  }

  /** A write failed: shown like a failed read. */
  fail(failure: KeptFailure): void {
    this.#settle()
    this.error = failure
  }

  #settle(): void {
    this.#seq += 1
    this.loading = false
    this.#inflight = null
  }

  async #read(seq: number): Promise<void> {
    try {
      const res = await this.#deps.fetch(this.url, { headers: { accept: 'application/json' } })
      const answer = await readJson<T>(res, `GET ${this.url}`)
      if (seq !== this.#seq) return
      if ('failure' in answer) {
        this.error = answer.failure
        return
      }
      this.value = answer.value
      this.#readAt = this.#deps.now()
    } catch (err) {
      if (seq !== this.#seq) return
      this.error = { said: null, detail: `GET ${this.url} failed: ${err instanceof Error ? err.message : String(err)}` }
    } finally {
      if (seq === this.#seq) {
        this.loading = false
        this.#inflight = null
      }
    }
  }
}
