import { m } from '$lib/paraglide/messages.js'

/** A campaign's and a recipient's status in the reader's language (Paraglide); unknown ones as they are. */
const CAMPAIGN: Record<string, () => string> = {
  draft: m.email_campaign_status_draft,
  scheduled: m.email_campaign_status_scheduled,
  running: m.email_campaign_status_running,
  paused: m.email_campaign_status_paused,
  sent: m.email_campaign_status_sent,
}

const RECIPIENT: Record<string, () => string> = {
  pending: m.email_campaign_recipient_pending,
  sending: m.email_campaign_status_running,
  sent: m.email_campaign_status_sent,
  suppressed: m.email_campaign_stat_suppressed,
  skipped: m.email_campaign_stat_skipped,
  failed: m.email_campaign_stat_failed,
}

export function campaignStatusLabel(status: string): string {
  return CAMPAIGN[status]?.() ?? status
}

export function recipientStatusLabel(status: string): string {
  return RECIPIENT[status]?.() ?? status
}
