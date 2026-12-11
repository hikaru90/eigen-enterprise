/**
 * What a campaign puts on the kernel event bus (src/lib/kernel/event-catalog.ts), for the activity
 * trail and for webhooks to forward (Owlery's campaign + email webhook events). Payloads are
 * observations — ids, the recipient's address, a status, a time, the clicked link — never the
 * mail's subject or body.
 */
export const CAMPAIGN_EVENT_TYPES = [
  'email.campaign_created',
  'email.campaign_updated',
  'email.campaign_deleted',
  'email.campaign_scheduled',
  'email.campaign_started',
  'email.campaign_paused',
  'email.campaign_resumed',
  'email.campaign_sent',
  'email.campaign_mail_sent',
  'email.campaign_mail_suppressed',
  'email.campaign_mail_failed',
  'email.campaign_mail_delivered',
  'email.campaign_mail_opened',
  'email.campaign_mail_clicked',
  'email.campaign_mail_bounced',
  'email.campaign_mail_complained',
  'email.campaign_mail_unsubscribed',
] as const

export type CampaignEventType = (typeof CAMPAIGN_EVENT_TYPES)[number]

/** Emits one event; `principalId` is the person (or key owner) who caused it, absent for the background send. */
export type CampaignEmit = (type: CampaignEventType, payload: Record<string, unknown>, principalId?: string) => Promise<void>
