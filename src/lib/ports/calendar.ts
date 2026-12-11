/**
 * Ports Calendar provides (plan/phase-module-releases.md §11): types only, published by the module
 * (modules/calendar/published/ports.ts; the SDK's byte copy is re-exported here, so the core's
 * consumers — the inbox ingest, the reminder tick, Calls, the bell, the security check — read one shape).
 */
export type {
  CalendarActiveBookingPage,
  CalendarBookingPages,
  CalendarCallEvent,
  CalendarCallEvents,
  CalendarInviteItem,
  CalendarInvites,
  CalendarMailScan,
  CalendarReminderPass,
  CalendarReminders,
  StoredMailRef,
} from '../../../contracts/sdk/official/published/calendar/ports'
