/**
 * Ports Calendar provides (plan/phase-module-releases.md §11): types only.
 *
 * - `calendar.mail-scan`: the inbox ingest hands each stored mail to Calendar, which queues the
 *   reading of a personal Inbox's mail for an agreed appointment (plan/calendar.md K7).
 * - `calendar.reminders`: the core's job-queue tick sends the reminders due before people's
 *   events (plan/calendar.md K3), while Calendar is switched on.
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
