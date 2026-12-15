import { WEBHOOK_DELIVERY_JOB } from '$lib/server/agents/constants'
import { SLEEP_CONSOLIDATION_TASK_ID } from '$lib/server/scheduled-tasks/constants'

export const OVERNIGHT_CONSOLIDATION_JOB = 'overnight_consolidation' as const
export const ONBOARDING_GROUNDING_PUSH_JOB = 'onboarding_grounding_push' as const
/** Calendar K7 (modules/calendar/mail-scan.ts keeps the same name). */
export const CALENDAR_MAIL_PROPOSAL_JOB = 'calendar_mail_proposal' as const
export const COMPANY_EXPORT_JOB = 'company_export' as const
/** Company import X4 (src/lib/server/import/company/live.ts). */
export const COMPANY_IMPORT_JOB = 'company_import' as const
/** Company import X4: embed one batch of imported rows again whose vectors another model made (src/lib/server/import/company/reembed.ts). */
export const COMPANY_IMPORT_REEMBED_JOB = 'company_import_reembed' as const
/** Module hub U2 §7 (modules/module-hub/live.ts queues it; its official.ts start() handles it). */
export const MODULE_HUB_SUMMARY_JOB = 'module_hub_summarize' as const
/** Drive: Memory re-indexes a saved document after the save answered (modules/drive/memory-reindex.ts; Drive's official.ts start() handles it). */
export const DRIVE_MEMORY_REINDEX_JOB = 'drive_memory_reindex' as const
/** Email: read one arrived mail ahead (modules/email/inbox/triage.ts keeps the same name). */
export const EMAIL_MAIL_TRIAGE_JOB = 'email_mail_triage' as const
/** Email: sort one arrived mail into Spam when the decision model says so (core-modules/email/inbox/spam.ts keeps the same name). */
export const EMAIL_MAIL_SPAM_JOB = 'email_mail_spam' as const
/** The interaction ledger's backfill run (src/lib/server/interactions/live.ts keeps the same name). */
export const INTERACTIONS_BACKFILL_JOB = 'interactions_backfill' as const
export { WEBHOOK_DELIVERY_JOB }
export const OVERNIGHT_CONSOLIDATION_TASK = SLEEP_CONSOLIDATION_TASK_ID

export const DEFAULT_OVERNIGHT_HOUR = 2
export const DEFAULT_OVERNIGHT_MINUTE = 0
export const DEFAULT_OVERNIGHT_TIMEZONE = 'UTC'

/** How often the global in-app ticker scans the queue. */
export const JOB_QUEUE_TICK_MS = 60_000

/** Max jobs processed per ticker pass (across all users). */
export const JOB_QUEUE_BATCH_LIMIT = 10
