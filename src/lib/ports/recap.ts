/**
 * Ports of the daily recap (modules/recap, an official module): types only.
 *
 * `recap.inbox`: a person's newest daily recap as an item of their notification inbox (the bell,
 * notifications.inbox) — kind `recap`, its text as the detail. Looked up at call time;
 * `port_unavailable` while the recap is not loaded or switched off (then the bell has no recap).
 */
export type RecapInboxItem = {
  key: string
  kind: 'recap'
  title: string
  detail: string
  href: string
  at: string
}

export type RecapInbox = {
  /** The person's newest sent recap of the last days (at most one), or none. */
  itemsFor(userId: string): Promise<RecapInboxItem[]>
}
