import type { ShellAttention } from '$lib/kernel/shell-tools'

/**
 * The sidebar's figures in the browser (owner, 2026-12-20; shell.attention). The layout's load
 * hands them as a promise (streamed, so a page change never waits for them) and re-runs on every
 * navigation: the layout follows each new one after the navigation. When the tab comes back the
 * layout asks again (`refresh`, GET /api/shell/attention). The newest answer wins; the last figures
 * stay shown until the next ones arrive.
 */
export class NavAttention {
  #view = $state<ShellAttention | null>(null)
  #latest: Promise<ShellAttention> | null = null

  constructor(private readonly fetchFn: typeof fetch = (input, init) => fetch(input, init)) {}

  get view(): ShellAttention | null {
    return this.#view
  }

  /** Shows `next` once it resolves, unless a newer one came meanwhile. The same promise twice is followed once. */
  follow(next: Promise<ShellAttention> | undefined): void {
    if (next === undefined || next === this.#latest) return
    this.#latest = next
    next.then(
      (view) => {
        if (this.#latest === next) this.#view = view
      },
      // The server read never rejects (each module's failure is in `failed`); this is the transport
      // (the streamed answer broke off, the request failed). Said loudly; the last figures stay.
      (err: unknown) => console.error('[shell] the sidebar figures did not arrive', err),
    )
  }

  /** Asks the server again (shell.attention as the signed-in person). */
  refresh(): void {
    this.follow(
      this.fetchFn('/api/shell/attention', { headers: { accept: 'application/json' } }).then(async (res) => {
        if (!res.ok) throw new Error(`GET /api/shell/attention answered ${res.status}: ${await res.text()}`)
        return (await res.json()) as ShellAttention
      }),
    )
  }
}
