/**
 * Server stand-ins for the §13 client-service specifiers (rules.mjs `SERVER_BRIDGES`). A module's
 * server render is not under the core's nucleus layout, so the core's `getContext` getters would
 * throw there; these give what the core's own server render of that layout shows: fresh keepers
 * that never connect (no feed, no status yet), present exactly when the layout makes them.
 */
import { renderPageData } from '../render-props'

/** A keeper dependency that only the browser may use (fails loud if a server render calls it). */
export const browserOnly = (what: string) => (): never => {
  throw new Error(`official module: ${what} is browser-only (called during a server render)`)
}

/** The nucleus layout makes my status and everyone's presence only while presence is on. */
export function presenceOn(): { me: string } | null {
  const data = renderPageData() as {
    user?: { id: string } | null
    liveFeeds?: { presence?: boolean }
  }
  return data.user && data.liveFeeds?.presence ? { me: data.user.id } : null
}
