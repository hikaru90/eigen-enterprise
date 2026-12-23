import { boolean, doublePrecision, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import type { StoredFact } from '$lib/i18n/stored-fact'

/**
 * The email platform (plan/phase-polish-1.md P-6; migration 0114 upward): the
 * Owlery feature set inside ee. Company-level tables (single tenant, no RLS).
 * Consumed only by modules/email/platform/store.ts.
 */

/** A sender domain verified at Amazon SES with our own DKIM key (BYO-DKIM). */
export const mailDomains = pgTable('mail_domains', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull().unique(),
  region: text('region').notNull(),
  /** SES VerificationStatus: NOT_STARTED | PENDING | SUCCESS | FAILED | TEMPORARY_FAILURE. */
  status: text('status').notNull().default('NOT_STARTED'),
  dkimSelector: text('dkim_selector').notNull(),
  /**
   * Base64 SPKI public key published as the DKIM TXT record (our BYO-DKIM). The private key lives only at Amazon.
   * Null for an adopted domain: Amazon's Easy DKIM (`dkimTokens`) or a key the owner published elsewhere.
   */
  publicKey: text('public_key'),
  /** Easy DKIM tokens of an adopted domain: one CNAME `<token>._domainkey` → `<token>.dkim.amazonses.com` each. */
  dkimTokens: jsonb('dkim_tokens').$type<string[]>(),
  /** The custom MAIL FROM subdomain at Amazon (mail.<domain> for ours); null = Amazon's own MAIL FROM. */
  mailFromDomain: text('mail_from_domain'),
  /** Already in the owner's Amazon SES account when added here: removing it here leaves it at Amazon. */
  adopted: boolean('adopted').notNull().default(false),
  dkimStatus: text('dkim_status').notNull().default('NOT_STARTED'),
  mailFromStatus: text('mail_from_status').notNull().default('NOT_STARTED'),
  dmarcAdded: boolean('dmarc_added').notNull().default(false),
  /** Open and click tracking for mail from this domain (the tracking configuration set). */
  tracking: boolean('tracking').notNull().default(false),
  /** The owner turned on receiving for this domain (MX → SES, migration 0130). */
  receiving: boolean('receiving').notNull().default(false),
  errorMessage: text('error_message'),
  /** The same problems as stored facts, worded in the reader's language (0293); null = only the English text. */
  errorFacts: jsonb('error_facts').$type<StoredFact[]>(),
  /** Still waiting on DNS: the background check keeps re-reading Amazon's status. */
  isVerifying: boolean('is_verifying').notNull().default(true),
  lastCheckedAt: timestamp('last_checked_at', { withTimezone: true }),
  createdBy: text('created_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})

/** A named from-address (identity). domainId null = an address Amazon verified on its own. */
export const mailSenders = pgTable('mail_senders', {
  id: uuid('id').primaryKey().defaultRandom(),
  address: text('address').notNull().unique(),
  displayName: text('display_name'),
  domainId: uuid('domain_id').references(() => mailDomains.id, { onDelete: 'cascade' }),
  createdBy: text('created_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
})

export const MAIL_SOURCES = ['system', 'agent', 'api', 'test', 'template', 'flow', 'double_opt_in', 'campaign'] as const
export type MailSource = (typeof MAIL_SOURCES)[number]

/** One row per mail the company sends: the sent-mail log. */
export type MessageRecipients = { to: string[]; cc: string[]; bcc: string[] }
export type MessageAttachment = { filename: string; contentType?: string; content: string }

export const mailMessages = pgTable('mail_messages', {
  id: uuid('id').primaryKey().defaultRandom(),
  sesMessageId: text('ses_message_id').unique(),
  source: text('source').$type<MailSource>().notNull(),
  status: text('status').notNull(),
  fromAddress: text('from_address').notNull(),
  toAddress: text('to_address').notNull(),
  replyTo: text('reply_to'),
  subject: text('subject').notNull(),
  html: text('html'),
  text: text('text'),
  /** False for system mail (sign-in codes): the body never lands in the log. */
  contentStored: boolean('content_stored').notNull(),
  headers: jsonb('headers').$type<{ name: string; value: string }[]>(),
  apiKeyId: uuid('api_key_id'),
  apiKeyName: text('api_key_name'),
  templateId: uuid('template_id'),
  contactId: uuid('contact_id'),
  flowId: uuid('flow_id'),
  /** The campaign that sent it (migration 0277; mail_campaigns, ON DELETE SET NULL). */
  campaignId: uuid('campaign_id'),
  scheduledAt: timestamp('scheduled_at', { withTimezone: true }),
  /**
   * API v1 (Owlery's /api/v1/emails): every To, Cc and Bcc when the mail has more
   * than the one to_address (to_address is then the first To). Null = to_address alone.
   */
  recipients: jsonb('recipients').$type<MessageRecipients>(),
  /** Attachments, base64, kept until the mail went out (scheduled sends need them). */
  attachments: jsonb('attachments').$type<MessageAttachment[]>(),
  /** The logged mail this one answers (In-Reply-To / References from its SES message id). */
  inReplyTo: uuid('in_reply_to'),
  error: text('error'),
  /** The same error as a stored fact, worded in the reader's language (0293); null = only the stored text. */
  errorFact: jsonb('error_fact').$type<StoredFact>(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})

/** The status timeline of one message (queued → sent → delivered → opened …). */
export const mailMessageEvents = pgTable('mail_message_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  messageId: uuid('message_id')
    .notNull()
    .references(() => mailMessages.id, { onDelete: 'cascade' }),
  status: text('status').notNull(),
  detail: jsonb('detail').$type<Record<string, unknown>>(),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).defaultNow().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
})

export const SUPPRESSION_REASONS = ['HARD_BOUNCE', 'COMPLAINT', 'MANUAL'] as const
export type SuppressionReason = (typeof SUPPRESSION_REASONS)[number]

/** Addresses the company never mails again (until removed). */
export const mailSuppressions = pgTable('mail_suppressions', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull().unique(),
  reason: text('reason').$type<SuppressionReason>().notNull(),
  /** The message id that caused it, or "human:<user id>" for a manual entry. */
  source: text('source'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})

/** The email module's durable background work, drained by the global job-queue tick. */
export const mailJobs = pgTable('mail_jobs', {
  id: uuid('id').primaryKey().defaultRandom(),
  kind: text('kind').notNull(),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  dedupeKey: text('dedupe_key'),
  status: text('status').notNull().default('pending'),
  runAt: timestamp('run_at', { withTimezone: true }).defaultNow().notNull(),
  attempts: integer('attempts').notNull().default(0),
  maxAttempts: integer('max_attempts').notNull().default(5),
  lastError: text('last_error'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})

/** What a layout is written in (migration 0115). */
export const LAYOUT_FORMATS = ['mjml', 'html'] as const
export type LayoutFormat = (typeof LAYOUT_FORMATS)[number]
/**
 * What a template is written in: a layout format, or `owl` — an email built in the visual
 * builder, its body the builder's JSON document (shell + sections; migration 0266). An owl
 * template carries its own frame and never uses a layout.
 */
export const TEMPLATE_FORMATS = [...LAYOUT_FORMATS, 'owl'] as const
export type TemplateFormat = (typeof TEMPLATE_FORMATS)[number]

/** A reusable wrapper (header, footer, styles from the Brand) with one {{content}} slot (migration 0115). */
export const mailLayouts = pgTable('mail_layouts', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  format: text('format').$type<LayoutFormat>().notNull(),
  body: text('body').notNull(),
  createdBy: text('created_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})

/** A subject + body with {{variables}}, optionally rendered inside a layout (migration 0115). */
export const mailTemplates = pgTable('mail_templates', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  subject: text('subject').notNull(),
  format: text('format').$type<TemplateFormat>().notNull(),
  body: text('body').notNull(),
  /** Plain-text version; null = derived from the rendered html. */
  textBody: text('text_body'),
  layoutId: uuid('layout_id').references(() => mailLayouts.id, { onDelete: 'restrict' }),
  /** Example values for the preview and the test send. */
  sampleVariables: jsonb('sample_variables').$type<Record<string, string>>().notNull().default({}),
  /** What the email is for, in the person's words (Owlery's template prompt; the AI's default brief). Migration 0273. */
  description: text('description'),
  /** Tags to group and filter emails (lower case, unique, at most 20 of 40 characters). Migration 0273. */
  tags: jsonb('tags').$type<string[]>().notNull().default([]),
  createdBy: text('created_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})

/**
 * The sender-reputation ledger (plan/mail-reputation.md R1, migration 0189): one row per SES Send,
 * hard bounce or complaint, with the slice it belongs to. Numbers only: no recipient, no subject,
 * no content; a webmail send is origin 'webmail' with no sender (S5 privacy).
 */
export const mailReputationLedger = pgTable(
  'mail_reputation_ledger',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** `<ses message id>:<kind>[:<feedback id>]`: an SNS redelivery is a no-op. */
    eventKey: text('event_key').notNull().unique(),
    sesMessageId: text('ses_message_id').notNull(),
    /** send | hard_bounce | complaint */
    kind: text('kind').notNull(),
    recipients: integer('recipients').notNull(),
    /** The mail's source (MailSource) or 'webmail'. */
    origin: text('origin').notNull(),
    sender: text('sender'),
    /** 'flow:<id>' | 'api_key:<id>' | null */
    ref: text('ref'),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('mail_reputation_ledger_kind_at_idx').on(t.kind, t.occurredAt), index('mail_reputation_ledger_message_idx').on(t.sesMessageId)],
)

/** Every reputation check (hourly, and "Check now"): the history on Email settings › Reputation (R7). */
export const mailReputationChecks = pgTable(
  'mail_reputation_checks',
  {
  id: uuid('id').primaryKey().defaultRandom(),
  /** unjudged | healthy | watch | held | paused */
  band: text('band').notNull(),
  recipients: integer('recipients').notNull(),
  bounces: integer('bounces').notNull(),
  complaints: integer('complaints').notNull(),
  bounceRate: doublePrecision('bounce_rate'),
  complaintRate: doublePrecision('complaint_rate'),
  /** own: HEALTHY | PROBATION | SHUTDOWN; managed: ENABLED | REINSTATED | DISABLED; null when unread. */
  awsStatus: text('aws_status'),
  /** own mode: GetAccount.SendingEnabled (null in managed mode or when unread). */
  awsSendingEnabled: boolean('aws_sending_enabled'),
  /** own | managed */
  mode: text('mode').notNull(),
  /** Amazon could not be read: its reason (the band then rests on our own rates and the last status). */
  awsError: text('aws_error'),
  reasons: jsonb('reasons').$type<string[]>().notNull().default([]),
  /** Flagged slices at that moment: dimension, value, band, rates. */
  slices: jsonb('slices').$type<Record<string, unknown>[]>().notNull().default([]),
  checkedAt: timestamp('checked_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('mail_reputation_checks_at_idx').on(t.checkedAt)],
)

/** An admin resumed sending after a hold (R6): the window restarts from here. */
export const mailReputationResets = pgTable('mail_reputation_resets', {
  id: uuid('id').primaryKey().defaultRandom(),
  resetBy: text('reset_by').notNull(),
  reason: text('reason').notNull(),
  /** The band and rates the reset cleared. */
  band: text('band').notNull(),
  recipients: integer('recipients').notNull(),
  bounceRate: doublePrecision('bounce_rate'),
  complaintRate: doublePrecision('complaint_rate'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
})

// ─── outbound webhooks (migration 0274, Owlery's webhook-service) ───────────

export const WEBHOOK_ENDPOINT_STATUSES = ['active', 'paused', 'auto_disabled'] as const
export type WebhookEndpointStatus = (typeof WEBHOOK_ENDPOINT_STATUSES)[number]

export const WEBHOOK_CALL_STATUSES = ['pending', 'in_progress', 'delivered', 'failed', 'discarded'] as const
export type WebhookCallStatus = (typeof WEBHOOK_CALL_STATUSES)[number]

/** An address the company's own systems registered to hear about mail; the signing secret is sealed. */
export const mailWebhookEndpoints = pgTable('mail_webhook_endpoints', {
  id: uuid('id').primaryKey().defaultRandom(),
  url: text('url').notNull(),
  description: text('description'),
  /** Webhook event types (modules/email/platform/webhooks/events.ts); empty = every event. */
  eventTypes: jsonb('event_types').$type<string[]>().notNull().default([]),
  /** Sender domains (names) whose events it gets (Owlery's domainIds); empty = every domain. Events without a domain (contacts, the bus) go to all. */
  domains: jsonb('domains').$type<string[]>().notNull().default([]),
  /** whsec_… sealed with a key derived from TENANT_MASTER_KEY (webhooks/secret.ts). */
  sealedSecret: text('sealed_secret').notNull(),
  status: text('status').$type<WebhookEndpointStatus>().notNull().default('active'),
  /** Calls that failed for good in a row; WEBHOOK_AUTO_DISABLE_THRESHOLD switches the endpoint off. */
  consecutiveFailures: integer('consecutive_failures').notNull().default(0),
  lastSuccessAt: timestamp('last_success_at', { withTimezone: true }),
  lastFailureAt: timestamp('last_failure_at', { withTimezone: true }),
  createdBy: text('created_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})

/** One delivery of one event to one endpoint: the delivery log. */
export const mailWebhookCalls = pgTable(
  'mail_webhook_calls',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    endpointId: uuid('endpoint_id')
      .notNull()
      .references(() => mailWebhookEndpoints.id, { onDelete: 'cascade' }),
    /** The event's id: the same on every endpoint that got it (receivers dedupe on it). */
    eventId: uuid('event_id').notNull(),
    type: text('type').notNull(),
    payload: jsonb('payload').$type<unknown>().notNull(),
    status: text('status').$type<WebhookCallStatus>().notNull().default('pending'),
    attempt: integer('attempt').notNull().default(0),
    lastError: text('last_error'),
    responseStatus: integer('response_status'),
    responseTimeMs: integer('response_time_ms'),
    responseText: text('response_text'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('mail_webhook_calls_endpoint_idx').on(t.endpointId, t.createdAt),
    uniqueIndex('mail_webhook_calls_event_idx').on(t.endpointId, t.eventId),
  ],
)

export const WEBHOOK_OUTBOX_KINDS = ['message_event', 'contact', 'domain'] as const
export type WebhookOutboxKind = (typeof WEBHOOK_OUTBOX_KINDS)[number]

/** What happened, written by database triggers (migration 0274) while an endpoint is active; drained by the email tick. */
export const mailWebhookOutbox = pgTable('mail_webhook_outbox', {
  id: uuid('id').primaryKey().defaultRandom(),
  kind: text('kind').$type<WebhookOutboxKind>().notNull(),
  op: text('op').$type<'INSERT' | 'UPDATE' | 'DELETE'>().notNull(),
  refId: uuid('ref_id').notNull(),
  oldStatus: text('old_status'),
  /** The deleted row (contacts without their token, domains without their key); null otherwise. */
  snapshot: jsonb('snapshot').$type<Record<string, unknown>>(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
})

/** How far the webhooks have read the kernel event bus (one row, id 'kernel'). */
export const mailWebhookBusCursor = pgTable('mail_webhook_bus_cursor', {
  id: text('id').primaryKey(),
  startedAt: timestamp('started_at', { withTimezone: true }).defaultNow().notNull(),
  lastTs: timestamp('last_ts', { withTimezone: true }),
  lastId: uuid('last_id'),
})

/** The email job queue's state (migration 0275): the last tick (heartbeat) and an admin's pause. One row, id 'mail'. */
export const mailQueueState = pgTable('mail_queue_state', {
  id: text('id').primaryKey(),
  paused: boolean('paused').notNull().default(false),
  pausedBy: text('paused_by'),
  pausedAt: timestamp('paused_at', { withTimezone: true }),
  lastTickAt: timestamp('last_tick_at', { withTimezone: true }),
  lastTickPid: integer('last_tick_pid'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})
