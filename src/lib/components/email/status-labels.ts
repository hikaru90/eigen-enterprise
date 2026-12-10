import { m } from '$lib/paraglide/messages.js'
import type { MessageStatus } from '../../../../modules/email/platform/status'

/**
 * The sent-mail log's status and source names in the reader's language (Paraglide). The English originals stay
 * in modules/email/platform/status.ts for the server and tools; the Email pages read these.
 */
const STATUS: Record<MessageStatus, () => string> = {
  scheduled: m.email_status_scheduled,
  queued: m.email_status_queued,
  sent: m.email_status_sent,
  delivery_delayed: m.email_status_delivery_delayed,
  bounced: m.email_status_bounced,
  rejected: m.email_status_rejected,
  rendering_failure: m.email_status_rendering_failure,
  delivered: m.email_status_delivered,
  opened: m.email_status_opened,
  clicked: m.email_status_clicked,
  complained: m.email_suppression_reason_complaint,
  failed: m.email_status_failed,
  cancelled: m.email_status_cancelled,
  suppressed: m.email_status_suppressed,
}

const SOURCE: Record<string, () => string> = {
  system: m.email_source_system,
  agent: m.email_source_agent,
  api: m.email_api_doc_title,
  test: m.email_source_test,
  template: m.email_source_template,
  flow: m.email_source_flow,
  double_opt_in: m.email_source_double_opt_in,
  campaign: m.email_source_campaign,
}

/** A message status in words; an unknown status is shown as it is. */
export function statusLabel(status: string): string {
  return STATUS[status as MessageStatus]?.() ?? status
}

/** Who sent a mail, in words; an unknown source is shown as it is. */
export function sourceLabel(source: string): string {
  return SOURCE[source]?.() ?? source
}
