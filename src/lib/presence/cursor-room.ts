/**
 * Which live-cursor room this tab is in (null: none). A room costs the tab one
 * long-lived connection, so it opens only when it is worth one: the shell
 * shows, the tab is visible, I am not in a call in another tab, and someone
 * else (a person, not an AI co-worker) is on this very page.
 *
 * Not in a call: a call tab and this tab share the browser's six HTTP/1.1
 * connections per host (lib/shell/shell-feeds.ts). The main tab already holds
 * the unread, presence and calls feeds (plus a page's own, Messages'), so a
 * cursor room on top left the call tab's token request waiting forever — the
 * call stuck on "connecting". The call tab says it is joining the moment it
 * starts (CallPresence), so the room is left before the token is asked for.
 */
export type CursorRoomInput = {
  shell: boolean
  visible: boolean
  inCallElsewhere: boolean
  path: string
  others: ReadonlyArray<{ coworker: boolean; where: { path: string | null } }>
}

export function cursorRoomFor(i: CursorRoomInput): string | null {
  if (!i.shell || !i.visible || i.inCallElsewhere) return null
  return i.others.some((p) => !p.coworker && p.where.path === i.path) ? i.path : null
}
