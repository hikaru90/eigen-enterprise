/**
 * Live cursors, the browser side (server: src/lib/server/presence/cursors.ts).
 * The tab is in at most one room — the page's path — and only while someone
 * else is on that page (the presence feed says so) and the tab is visible:
 * the layout calls sync() after a navigation, on a presence change and when
 * the tab is shown or hidden. No effect watches anything.
 *
 * My pointer goes out at most every SEND_MS (the last position always goes
 * out); a cursor that stops moving fades after IDLE_MS and is dropped after
 * DROP_MS.
 *
 * The person's own switch (their menu at the foot of the sidebar) is kept here
 * too: while mouse movement sharing is disabled nothing goes out; the others'
 * cursors stay visible.
 */

import { shownErrorOf, type ShownError } from '$lib/errors/agent-report'
import { m } from '$lib/paraglide/messages.js'

export type CursorPoint = { x: number; y: number }
type CursorFrame = { userId: string; name: string; point: CursorPoint | null }

export type RemoteCursor = { userId: string; name: string; x: number; y: number; at: number; color: string }

export type CursorSource = {
  readonly readyState: number
  addEventListener(type: string, fn: (e: Event) => void): void
  close(): void
}

export type LiveCursorsEnv = {
  open: (room: string) => CursorSource
  post: (room: string, point: CursorPoint | null) => Promise<Response>
  /** Stores the person's switch (PUT /api/profile/cursor-sharing). */
  save: (shared: boolean) => Promise<Response>
  now: () => number
  onError: (message: string, err?: unknown) => void
}

export const SEND_MS = 80
export const IDLE_MS = 5_000
export const DROP_MS = 60_000

/** Small accents, never neon (restrained palette): the same person always gets the same one. */
export const CURSOR_COLORS = ['#e2654c', '#4f6bed', '#2a9d8f', '#c98a14', '#9b5de5', '#d6457a'] as const

export function cursorColor(userId: string): string {
  let h = 0
  for (let i = 0; i < userId.length; i++) h = (h * 31 + userId.charCodeAt(i)) | 0
  return CURSOR_COLORS[Math.abs(h) % CURSOR_COLORS.length]
}

export class LiveCursors {
  cursors = $state<RemoteCursor[]>([])
  /** Ticks every second while in a room, so idle cursors fade without an effect. */
  now = $state(0)
  room = $state<string | null>(null)
  /** Do the others see my pointer: my own stored switch. */
  sharing = $state(true)
  saving = $state(false)
  /** The switch could not be saved (shown, never hidden). */
  error = $state<ShownError | null>(null)

  #source: CursorSource | null = null
  #ready = false
  #shared = true
  #lastSent = 0
  #pending: CursorPoint | null | undefined = undefined
  #timer: ReturnType<typeof setTimeout> | null = null
  #tick: ReturnType<typeof setInterval> | null = null

  constructor(
    private readonly env: LiveCursorsEnv,
    sharing: boolean,
  ) {
    this.sharing = sharing
  }

  /** My own switch: stored first, then it counts from the next move on. */
  async setSharing(on: boolean): Promise<void> {
    this.saving = true
    this.error = null
    try {
      const res = await this.env.save(on)
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as unknown
        this.error = shownErrorOf(body) ?? { error: m.presence_cursor_save_failed({ reason: `HTTP ${res.status}` }), agent: null }
        return
      }
      this.sharing = on
      this.#shared = true
      this.#pending = undefined
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      this.error = { error: m.presence_cursor_save_failed({ reason }), agent: null }
    } finally {
      this.saving = false
    }
  }

  /** In this room now (null: none). Same room: nothing changes. */
  sync(room: string | null): void {
    if (room === this.room) return
    this.#leave()
    if (!room) return
    this.room = room
    this.#shared = true
    this.now = this.env.now()
    const source = this.env.open(room)
    this.#source = source
    source.addEventListener('cursors', (e) => {
      if (this.#source !== source) return
      this.#ready = true
      this.#apply(JSON.parse((e as MessageEvent<string>).data) as CursorFrame[])
    })
    // The browser reconnects by itself; until the server has us in the room again, moves wait.
    source.addEventListener('error', () => {
      if (this.#source === source) this.#ready = false
    })
    this.#tick = setInterval(() => this.#prune(), 1_000)
  }

  /** My pointer moved on the page (null: it left the page). */
  move(point: CursorPoint | null): void {
    if (!this.room || !this.sharing || !this.#shared) return
    this.#pending = point
    if (this.#timer) return
    const wait = Math.max(0, this.#lastSent + SEND_MS - this.env.now())
    this.#timer = setTimeout(() => this.#flush(), wait)
  }

  close(): void {
    this.#leave()
  }

  #flush(): void {
    this.#timer = null
    const room = this.room
    const point = this.#pending
    if (!room || point === undefined || !this.#ready) return
    this.#pending = undefined
    this.#lastSent = this.env.now()
    this.env
      .post(room, point)
      .then(async (res) => {
        // 409: the server has not seen this tab in the room yet (just joined, or a reconnect); the next move retries.
        if (res.status === 409) return
        if (!res.ok) throw new Error(`moving the cursor answered ${res.status}`)
        const body = (await res.json()) as { shared: boolean }
        // "Share where I am" is off, or sharing was disabled elsewhere: my cursor is mine alone until the next page.
        if (!body.shared) this.#shared = false
      })
      .catch((err: unknown) => this.env.onError('Sending my live cursor failed', err))
  }

  #apply(frames: CursorFrame[]): void {
    const at = this.env.now()
    // A scratch map, spread into the reactive `cursors` array below: nothing reads it reactively.
    // eslint-disable-next-line svelte/prefer-svelte-reactivity
    const next = new Map(this.cursors.map((c) => [c.userId, c]))
    for (const f of frames) {
      if (!f.point) next.delete(f.userId)
      else next.set(f.userId, { userId: f.userId, name: f.name, x: f.point.x, y: f.point.y, at, color: cursorColor(f.userId) })
    }
    this.cursors = [...next.values()]
  }

  #prune(): void {
    this.now = this.env.now()
    if (this.cursors.some((c) => this.now - c.at > DROP_MS)) this.cursors = this.cursors.filter((c) => this.now - c.at <= DROP_MS)
  }

  #leave(): void {
    this.#source?.close()
    this.#source = null
    this.#ready = false
    if (this.#timer) clearTimeout(this.#timer)
    if (this.#tick) clearInterval(this.#tick)
    this.#timer = null
    this.#tick = null
    this.#pending = undefined
    this.room = null
    this.cursors = []
  }
}
