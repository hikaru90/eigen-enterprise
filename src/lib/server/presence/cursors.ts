/**
 * Live cursors (owner 2026-12-21: "see where their cursors are so I don't feel
 * alone"): everyone on the same page sees each other's pointer. A room is the
 * page's path; nothing is stored, this process fans a move out to the people
 * subscribed to that room right now (like presence, index.ts: a blue-green
 * switch settles on the next reconnect).
 *
 * A point is { x, y }: x the share of the content pane's width (0–1, pages
 * reflow with width), y the pixel offset from the top of the scrolled content.
 * `null` = the pointer left the page (the others hide it).
 */

export type CursorPoint = { x: number; y: number }
export type CursorFrame = { userId: string; name: string; point: CursorPoint | null }

type Sub = { userId: string; send: (frames: CursorFrame[]) => void }
type Last = CursorFrame & { at: number }

/** A cursor that has not moved for this long is not sent to someone joining. */
export const CURSOR_FRESH_MS = 10_000
/** At most one move per person per this many ms is fanned out (the client sends every ~80 ms). */
export const CURSOR_MIN_GAP_MS = 40
export const MAX_ROOM_LENGTH = 512

export class CursorRooms {
  readonly #subs = new Map<string, Set<Sub>>()
  readonly #last = new Map<string, Map<string, Last>>()

  constructor(private readonly now: () => number) {}

  /** Opens a room for one tab: the fresh cursors at once (never the person's own), then every move. */
  subscribe(room: string, userId: string, send: (frames: CursorFrame[]) => void): () => void {
    const sub: Sub = { userId, send }
    let subs = this.#subs.get(room)
    if (!subs) this.#subs.set(room, (subs = new Set()))
    subs.add(sub)
    const at = this.now()
    const fresh = [...(this.#last.get(room)?.values() ?? [])]
      .filter((c) => c.userId !== userId && c.point && at - c.at < CURSOR_FRESH_MS)
      .map(({ userId: id, name, point }) => ({ userId: id, name, point }))
    send(fresh)
    return () => this.#unsubscribe(room, sub)
  }

  /** True when this person has a tab in the room (a move from anywhere else is refused). */
  inRoom(room: string, userId: string): boolean {
    for (const s of this.#subs.get(room) ?? []) if (s.userId === userId) return true
    return false
  }

  /** Fans the move out to the room's other people; false when it came too soon after the last one (dropped). */
  move(room: string, userId: string, name: string, point: CursorPoint | null): boolean {
    const at = this.now()
    let last = this.#last.get(room)
    if (!last) this.#last.set(room, (last = new Map()))
    const prev = last.get(userId)
    if (prev && point && prev.point && at - prev.at < CURSOR_MIN_GAP_MS) return false
    last.set(userId, { userId, name, point, at })
    this.#fanOut(room, userId, { userId, name, point })
    return true
  }

  /** Takes the person's pointer off every page the others see it on (they stopped sharing it). */
  hide(userId: string): void {
    for (const [room, last] of this.#last) {
      const prev = last.get(userId)
      if (!prev) continue
      last.delete(userId)
      if (prev.point) this.#fanOut(room, userId, { userId, name: prev.name, point: null })
    }
  }

  #fanOut(room: string, from: string, frame: CursorFrame): void {
    for (const s of this.#subs.get(room) ?? []) if (s.userId !== from) s.send([frame])
  }

  #unsubscribe(room: string, sub: Sub): void {
    const subs = this.#subs.get(room)
    if (!subs) return
    subs.delete(sub)
    if (subs.size === 0) {
      this.#subs.delete(room)
      this.#last.delete(room)
      return
    }
    // Their last tab here closed: the others hide their cursor.
    if (![...subs].some((s) => s.userId === sub.userId)) {
      const prev = this.#last.get(room)?.get(sub.userId)
      this.#last.get(room)?.delete(sub.userId)
      if (prev) this.#fanOut(room, sub.userId, { userId: sub.userId, name: prev.name, point: null })
    }
  }
}

/** A room is a path inside the app ("/drive/folder/…"); anything else is refused. */
export function parseRoom(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_ROOM_LENGTH) return null
  if (!raw.startsWith('/') || raw.startsWith('//') || /[\s?#]/.test(raw)) return null
  return raw
}

/** { x: 0–1, y: ≥ 0 } or null; anything else is refused. */
export function parsePoint(raw: unknown): CursorPoint | null | undefined {
  if (raw === null) return null
  if (typeof raw !== 'object') return undefined
  const { x, y } = raw as Record<string, unknown>
  if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return undefined
  if (x < 0 || x > 1 || y < 0 || y > 1_000_000) return undefined
  return { x, y }
}

let rooms: CursorRooms | null = null

/** This process's rooms. */
export function cursorRooms(): CursorRooms {
  rooms ??= new CursorRooms(() => Date.now())
  return rooms
}
