import { eq } from 'drizzle-orm'
import type { AppDatabase } from '$lib/server/db/context'
import { userPreference } from '$lib/server/db/schema'
import { cursorRooms } from './cursors'

/**
 * Whether a person's mouse pointer is shown to the others on a page (live
 * cursors, cursors.ts), stored in user_preference.share_cursor. No preference
 * row yet = shared (the column's default). Their own switch, apart from "Share
 * where I am": off there hides the pointer too, off here hides only the pointer.
 */
export type CursorSharingStore = {
  get(userId: string): Promise<boolean>
  set(userId: string, on: boolean): Promise<void>
}

export function dbCursorSharingStore(db: AppDatabase): CursorSharingStore {
  return {
    async get(userId) {
      const [row] = await db
        .select({ on: userPreference.shareCursor })
        .from(userPreference)
        .where(eq(userPreference.userId, userId))
        .limit(1)
      return row?.on ?? true
    },
    async set(userId, on) {
      await db
        .insert(userPreference)
        .values({ userId, shareCursor: on })
        .onConflictDoUpdate({ target: userPreference.userId, set: { shareCursor: on, updatedAt: new Date() } })
    },
  }
}

/** A switch made in another process (a blue-green deploy runs two) counts here after this long. */
export const CURSOR_SHARING_TTL_MS = 5_000

/**
 * The store as the live cursors ask it: about twelve times a second per moving
 * person, so an answer is kept for a moment. A switch counts at once, and off
 * takes the pointer off the others' pages (`hide`).
 */
export class CursorSharing implements CursorSharingStore {
  readonly #known = new Map<string, { on: boolean; at: number }>()
  #revision = 0

  constructor(
    private readonly store: CursorSharingStore,
    private readonly hide: (userId: string) => void,
    private readonly now: () => number,
  ) {}

  async get(userId: string): Promise<boolean> {
    const known = this.#known.get(userId)
    if (known && this.now() - known.at < CURSOR_SHARING_TTL_MS) return known.on
    const readAt = this.#revision
    const on = await this.store.get(userId)
    // Someone switched while this was being read: the answer may be the old one.
    if (readAt !== this.#revision) return this.get(userId)
    this.#known.set(userId, { on, at: this.now() })
    return on
  }

  async set(userId: string, on: boolean): Promise<void> {
    await this.store.set(userId, on)
    this.#revision++
    this.#known.set(userId, { on, at: this.now() })
    if (!on) this.hide(userId)
  }
}

let sharing: CursorSharing | null = null

/** This process's switches (the app pool, outside any request scope). */
export async function cursorSharing(): Promise<CursorSharing> {
  if (sharing) return sharing
  const { appSql, createScopedDrizzle } = await import('$lib/server/db')
  sharing ??= new CursorSharing(
    dbCursorSharingStore(createScopedDrizzle(appSql)),
    (userId) => cursorRooms().hide(userId),
    () => Date.now(),
  )
  return sharing
}
