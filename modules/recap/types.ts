/**
 * The daily recap (wish b91e73fa): every member gets a short summary of what happened since their
 * last recap, in the morning of their own day, on the bell and as a push (the notifications
 * module's inbox + push). It needs no other module: no chat gateway, no email.
 *
 * Shape of one recap (AGENTS.md "decision shape picks the engine"):
 *   1. code picks the facts: the member's own registry reads (the dashboard's read tools), as
 *      them, filtered to the window since their last recap — counts, titles and names only;
 *   2. one gateway call writes the short text from those facts, in the member's language;
 *      the model writes, it never decides whether or what to send;
 *   3. nothing happened → nothing is sent (the day is still recorded, so it is not retried).
 *
 * On by default for every member (no settings row = on); a member switches theirs off with
 * recap.settings_set. Idempotent per member per local day (recap_deliveries' unique key).
 */

import type { Locale, ModuleMember } from '../../contracts/sdk/official'

export const RECAP_MODULE_ID = 'recap'

export const RECAP_TOOL_NAMES = ['recap.settings_get', 'recap.settings_set', 'recap.run_now', 'recap.latest'] as const

/** Emitted after a recap was sent or found empty (metadata only: never the text). */
export const RECAP_COMPLETED_EVENT = 'recap.completed'

/** The morning window in the member's local time: from 08:00, catching up until noon. */
export const RECAP_FROM_MINUTES = 8 * 60
export const RECAP_UNTIL_MINUTES = 12 * 60
/** The first recap of a member looks back this far. */
export const FIRST_WINDOW_MS = 24 * 60 * 60 * 1000
/** A failed recap is tried this many times on its day, then left (its error stays visible). */
export const MAX_ATTEMPTS = 3
/** The bell shows the newest sent recap of this many days. */
export const BELL_DAYS = 7

export type RecapLocale = Locale

/** A member the recap is written for: a person of the company, with their kernel roles. */
export type RecapMember = ModuleMember

export type RecapStatus = 'pending' | 'sent' | 'empty' | 'failed'

export type RecapDelivery = {
  id: string
  memberId: string
  /** YYYY-MM-DD in `timeZone`. */
  day: string
  timeZone: string
  windowStart: Date
  windowEnd: Date
  status: RecapStatus
  body: string | null
  attempts: number
  error: string | null
  createdAt: Date
  updatedAt: Date
}

export type ClaimInput = {
  memberId: string
  day: string
  timeZone: string
  windowStart: Date
  windowEnd: Date
  at: Date
}

export type RecapStore = {
  /** The members of `ids` who chose (a row exists): true/false. Missing = never chose = on. */
  memberChoices(ids: string[]): Promise<Map<string, boolean>>
  setMemberEnabled(memberId: string, enabled: boolean, at: Date): Promise<void>
  companyTimeZone(): Promise<string | null>
  setCompanyTimeZone(timeZone: string, actorId: string, at: Date): Promise<void>
  /** The member's recap of `day`, if any. */
  ofDay(memberId: string, day: string): Promise<RecapDelivery | null>
  /** The newest recap of the member that was sent or found empty, before `day`. */
  lastFinishedBefore(memberId: string, day: string): Promise<RecapDelivery | null>
  /**
   * Takes the member's recap of `day`: inserts it pending, or takes back a failed one with
   * attempts left (attempts + 1). null when another tick holds it or it is done.
   */
  claim(input: ClaimInput): Promise<RecapDelivery | null>
  finish(id: string, outcome: { status: 'sent' | 'empty'; body: string | null }, at: Date): Promise<void>
  fail(id: string, error: string, at: Date): Promise<void>
  /** The member's newest sent recap created at or after `since`. */
  newestSent(memberId: string, since: Date): Promise<RecapDelivery | null>
  /**
   * A member left (lifecycle.memberRemoved): deletes their switch and every recap of theirs.
   * Idempotent. Returns how many rows went.
   */
  forgetMember(memberId: string): Promise<{ settings: number; deliveries: number }>
}

/** A push to a person's devices: 'no_device' when they have none with notifications on. */
export type RecapPush = (
  memberId: string,
  payload: { title: string; body: string; url: string; tag: string },
) => Promise<'sent' | 'no_device'>

/** The writer: one gateway call that turns the facts into the short text. */
export type RecapWriter = (input: {
  memberId: string
  name: string
  locale: RecapLocale
  facts: RecapFacts
}) => Promise<string>

/** Runs a registry read tool as the member (what they may see, nothing more). */
export type RecapReader = <T>(member: RecapMember, tool: string, input: unknown) => Promise<T>

export type RecapDeps = {
  now: () => Date
  store: RecapStore
  members: () => Promise<RecapMember[]>
  /** The member's own stored time zone (Settings → Notifications), null when they set none. */
  memberTimeZone: (memberId: string) => Promise<string | null>
  locale: (memberId: string) => Promise<RecapLocale>
  active: (moduleId: string) => Promise<boolean>
  read: RecapReader
  write: RecapWriter
  push: RecapPush
  /** recap.completed (metadata only). */
  emit: (payload: Record<string, unknown>) => Promise<void>
}

/** The facts of one recap: observations in the window, picked by code. */
export type RecapFacts = {
  window: { from: string; to: string }
  /** Conversations with unread messages for the member (Messages). */
  messages: { unread: number; conversations: Array<{ title: string; unread: number }> } | null
  /** Calls that ended in the window (Calls). */
  calls: { ended: Array<{ title: string; endedAt: string }> } | null
  /** Tasks given to the member, and done by others, in the window (Memory › Tasks). */
  tasks: {
    givenToYou: Array<{ title: string; by: string }>
    doneForYou: Array<{ title: string; by: string }>
    openForYou: number
  } | null
  /** Files added or changed in the window that the member can see (Drive). */
  drive: { changed: number; names: string[] } | null
  /** AI co-workers' finished runs in the window. */
  coworkers: { work: Array<{ name: string; runs: number }> } | null
  /** The member's appointments today (their local day; Calendar). */
  today: { events: Array<{ title: string; start: string; allDay: boolean }> } | null
}
