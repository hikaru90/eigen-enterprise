/**
 * Ports Calls provides (plan/phase-module-releases.md §11): types only.
 *
 * `calls.scheduler`: Calendar books a call on an event through Calls' own schedule (the same
 * service call as calls.schedule and the New call dialog, as the same person), and checks that a
 * linked call is one the person is in (plan/calendar.md K3). Calls' refusals come back as values
 * (its error code and sentence), so the consumer maps them without importing Calls.
 */
export type CallsRefusalCode =
  | 'not_found'
  | 'forbidden'
  | 'invalid'
  | 'conflict'
  | 'not_configured'
  | 'unavailable'

export type CallsBooking = {
  title: string
  startsAt: Date
  durationMinutes: number
  /** Colleagues to invite. */
  memberIds: string[]
  /** People outside the company (their addresses): they get the call link by email. */
  guests: string[]
  /** The zone the invitation shows times in. */
  timeZone: string
  /** Another provider's link instead of a room of our own. */
  externalUrl: string | null
}

export type CallsScheduler = {
  /** Book a meeting as this person (calls.schedule). */
  book(
    userId: string,
    input: CallsBooking,
  ): Promise<
    | { ok: true; callId: string; invited: number }
    | { ok: false; code: CallsRefusalCode; message: string }
  >
  /** Whether the person is in this call (can see and join it). */
  canJoin(userId: string, callId: string): Promise<boolean>
}
