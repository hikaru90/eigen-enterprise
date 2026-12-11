/** Push notifications of an official module: to one person's devices, through the core. */
/** `badge` (appended, messages on the SDK): the app-icon count the service worker sets; omitted = left as is. */
export type PushPayload = { title: string; body: string; url: string; tag: string; badge?: number }

export type PushResult = { sent: number; failed: number; removed: number; errors: string[] }

export type ModulePush = {
  /** null when the person has no device with notifications on. */
  toPerson(personId: string, payload: PushPayload): Promise<PushResult | null>
  // ── messages on the SDK (appended) ──
  /** Whether the person has a device with notifications on (read in their own scope). */
  hasDevice(personId: string): Promise<boolean>
  /** Closes the notification `tag` on every device of the person (and sets the badge, when given). */
  clear(personId: string, payload: { tag: string; badge?: number }): Promise<void>
}
