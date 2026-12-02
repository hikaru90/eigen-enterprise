/**
 * Ports Calendar provides (plan/phase-module-releases.md §11): types only.
 *
 * - `calendar.mail-scan`: the inbox ingest hands each stored mail to Calendar, which queues the
 *   reading of a personal Inbox's mail for an agreed appointment (plan/calendar.md K7).
 * - `calendar.reminders`: the core's job-queue tick sends the reminders due before people's
 *   events (plan/calendar.md K3), while Calendar is switched on.
 * - `calendar.call-events`: Calls places a call set up in it (New call, calls.schedule) in its
 *   host's calendar, with the invited colleagues as guests (wish 1f63200c).
 */
export type StoredMailRef = {
  messageId: string
  mailbox: { id: string; kind: 'personal' | 'shared'; ownerUserId: string | null }
  folder: string
}

export type CalendarMailScan = {
  /** Queues the appointment reading of a stored mail; false when it is not one Calendar reads. */
  queue(mail: StoredMailRef): Promise<boolean>
}

export type CalendarReminderPass = { sent: number; noDevice: number; failed: number }

export type CalendarReminders = {
  /** One pass: send every calendar reminder that is due now (each once). */
  sendDue(now?: Date): Promise<CalendarReminderPass>
}

/** A call set up in Calls, as its host's calendar event. */
export type CalendarCallEvent = {
  callId: string
  title: string
  startsAt: Date
  endsAt: Date
  timeZone: string
  /** The colleagues invited to the call (guests of the event). */
  memberIds: string[]
}

export type CalendarCallEvents = {
  /** Places the call in this person's calendar; a refusal comes back as Calendar's sentence. */
  place(userId: string, event: CalendarCallEvent): Promise<{ ok: true; eventId: string } | { ok: false; message: string }>
}
