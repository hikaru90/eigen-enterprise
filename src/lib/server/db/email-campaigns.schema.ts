import { boolean, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { mailContactLists, mailContacts } from './email-contacts.schema'
import { mailMessages, mailTemplates } from './email.schema'

/**
 * Campaigns (migration 0274; Owlery's campaign service): one email sent once to everyone subscribed on
 * one or more lists, now or at a set time, in rate-limited batches through the one send path.
 * Consumed only by modules/email/platform/campaigns.
 */

export const CAMPAIGN_STATUSES = ['draft', 'scheduled', 'running', 'paused', 'sent'] as const
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number]

/** Where a campaign was made: the Email pages, the assistant / CLI (registry tools) or the public API. */
export const CAMPAIGN_ORIGINS = ['ui', 'agent', 'api'] as const
export type CampaignOrigin = (typeof CAMPAIGN_ORIGINS)[number]

export const mailCampaigns = pgTable(
  'mail_campaigns',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    status: text('status').$type<CampaignStatus>().notNull().default('draft'),
    /** The email it sends (a saved template, any format); null once that template was deleted. */
    templateId: uuid('template_id').references(() => mailTemplates.id, { onDelete: 'set null' }),
    /** One of the senders; null = the company's default sender. */
    fromAddress: text('from_address'),
    replyTo: text('reply_to'),
    /** Overrides the template's subject (may hold {{ variables }}); null = the template's. */
    subject: text('subject'),
    /** Overrides the preview line mail apps show after the subject; null = the template's. */
    preheader: text('preheader'),
    scheduledAt: timestamp('scheduled_at', { withTimezone: true }),
    /** Mails per batch (Owlery's batchSize). */
    batchSize: integer('batch_size').notNull().default(500),
    /** Pause between two batches in minutes (Owlery's batchWindowMinutes). */
    batchWindowMinutes: integer('batch_window_minutes').notNull().default(0),
    /** At most this many mails per second. */
    sendRate: integer('send_rate').notNull().default(10),
    /** The next batch may not start before this (the batch window, Amazon's throttling). */
    nextBatchAt: timestamp('next_batch_at', { withTimezone: true }),
    /** Held while one server sends a batch; a crashed sender's lease runs out and the next tick resumes. */
    leaseUntil: timestamp('lease_until', { withTimezone: true }),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    /** Why the send paused itself (reputation hold, sender, repeated failures); null when a person paused it. */
    pausedReason: text('paused_reason'),
    createdVia: text('created_via').$type<CampaignOrigin>().notNull().default('ui'),
    apiKeyId: uuid('api_key_id'),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('mail_campaigns_due_idx').on(t.status, t.scheduledAt), index('mail_campaigns_created_idx').on(t.createdAt)],
)

export const mailCampaignLists = pgTable(
  'mail_campaign_lists',
  {
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => mailCampaigns.id, { onDelete: 'cascade' }),
    listId: uuid('list_id')
      .notNull()
      .references(() => mailContactLists.id, { onDelete: 'cascade' }),
    /** The order the lists were chosen in: an address on two lists is reached through the first. */
    position: integer('position').notNull().default(0),
  },
  (t) => [primaryKey({ name: 'mail_campaign_lists_pk', columns: [t.campaignId, t.listId] }), index('mail_campaign_lists_list_idx').on(t.listId)],
)

export const RECIPIENT_STATUSES = ['pending', 'sending', 'sent', 'suppressed', 'skipped', 'failed'] as const
export type RecipientStatus = (typeof RECIPIENT_STATUSES)[number]

export const mailCampaignRecipients = pgTable(
  'mail_campaign_recipients',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    campaignId: uuid('campaign_id')
      .notNull()
      .references(() => mailCampaigns.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    /** The contact (one address on one list) whose unsubscribe link the mail carries. */
    contactId: uuid('contact_id').references(() => mailContacts.id, { onDelete: 'set null' }),
    listId: uuid('list_id'),
    status: text('status').$type<RecipientStatus>().notNull().default('pending'),
    /** Its row in the sent-mail log. */
    messageId: uuid('message_id').references(() => mailMessages.id, { onDelete: 'set null' }),
    attempts: integer('attempts').notNull().default(0),
    error: text('error'),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    openedAt: timestamp('opened_at', { withTimezone: true }),
    clickedAt: timestamp('clicked_at', { withTimezone: true }),
    bouncedAt: timestamp('bounced_at', { withTimezone: true }),
    hardBounced: boolean('hard_bounced').notNull().default(false),
    complainedAt: timestamp('complained_at', { withTimezone: true }),
    unsubscribedAt: timestamp('unsubscribed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('mail_campaign_recipients_once_idx').on(t.campaignId, t.email),
    index('mail_campaign_recipients_status_idx').on(t.campaignId, t.status),
    index('mail_campaign_recipients_message_idx').on(t.messageId),
  ],
)

/** The public API's Idempotency-Key replays (Owlery's idempotency service), 24 hours per key. */
export const mailCampaignIdempotency = pgTable(
  'mail_campaign_idempotency',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    keyId: uuid('key_id').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    requestHash: text('request_hash').notNull(),
    status: text('status').$type<'pending' | 'done'>().notNull().default('pending'),
    responseStatus: integer('response_status'),
    response: jsonb('response').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('mail_campaign_idempotency_key_idx').on(t.keyId, t.idempotencyKey)],
)
