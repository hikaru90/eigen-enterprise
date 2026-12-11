import { sql } from 'drizzle-orm'
import { boolean, check, index, integer, numeric, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import {
  COWORKER_RUN_STATUSES,
  COWORKER_STOP_REASONS,
  COWORKER_TRIGGER_KINDS,
  type CoworkerEventKind,
  type CoworkerEventOutcome,
  type CoworkerEventRouteOutcome,
} from './published/ports'

/**
 * The AI co-workers' own tables, owned by the module (plan/phase-module-repos.md R4).
 *
 * Where they live: core migrations 0171–0177 created them in the company schema before module
 * schemas existed; the host adopts them into mod_coworkers with their data when it provisions the
 * module (src/lib/server/module-db-adopt.ts), leaving a compatibility view in the company schema for
 * a rollback to an older core. The module reaches them on its own connection (`ctx.data.db()`,
 * search_path mod_coworkers, so the names here stay unqualified). Company-level, no RLS: the
 * coworkers.* tools decide who reads and changes what.
 *
 * NOT here (they stay core, plan/progress.md "co-workers step 1"): `coworker_profile`,
 * `org_position`, `org_position_report`. A co-worker is a principal (a `user` row plus its profile)
 * and the org chart seats people too; the module writes them through the host's identity service
 * (`agentRuntimeOf(ctx).identity`).
 *
 * Foreign keys into the core, undeclared here (a module never imports a core table); they moved
 * with the tables and keep working:
 *  - to "user" (ON DELETE CASCADE / SET NULL): coworker_rhythm, coworker_run (+ requested_by),
 *    coworker_run_notice, coworker_event_subscription, coworker_event_observation. A removed
 *    member's rows go through the module's `lifecycle.memberRemoved` (official.ts); the next
 *    release's `-- ee:contract` step drops these FKs (drizzle/next-release/coworkers_adoption_contract.sql).
 *  - to Messages' message_conversations / messages, Memory's assigned_tasks and the core's
 *    decision_log (ON DELETE CASCADE / SET NULL): they stay until those owners publish an event a
 *    hook could follow (as calendar's FKs into Email).
 */

/**
 * A co-worker's rhythm (C6, migration 0173): a scheduled check-in — fixed weekdays at a wall time in
 * a time zone, like reminders — with what to do and the conversation it posts in. last_slot_at is
 * the slot it handled last.
 */
export const coworkerRhythm = pgTable(
  'coworker_rhythm',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    coworkerUserId: text('coworker_user_id').notNull(),
    /** RFC 5545 weekday codes, Monday first. */
    weekdays: text('weekdays').array().notNull(),
    /** HH:MM, 24 h. */
    localTime: text('local_time').notNull(),
    timeZone: text('time_zone').notNull(),
    instruction: text('instruction').notNull(),
    targetConversationId: uuid('target_conversation_id').notNull(),
    enabled: boolean('enabled').default(true).notNull(),
    lastSlotAt: timestamp('last_slot_at', { withTimezone: true }).notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('coworker_rhythm_coworker_idx').on(t.coworkerUserId, t.createdAt),
    check(
      'coworker_rhythm_weekdays_check',
      sql`cardinality(${t.weekdays}) BETWEEN 1 AND 7 AND ${t.weekdays} <@ ARRAY['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU']::text[]`,
    ),
    check('coworker_rhythm_time_check', sql`${t.localTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`),
    check('coworker_rhythm_instruction_check', sql`length(btrim(${t.instruction})) BETWEEN 1 AND 2000`),
  ],
)

/**
 * One co-worker turn: the turn queue and the visible run log (C3, migration 0171). Queued once per
 * (co-worker, triggering message) — the unique index turns every app process's insert but one into a
 * no-op — then claimed, run and finished.
 */
export const coworkerRun = pgTable(
  'coworker_run',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    coworkerUserId: text('coworker_user_id').notNull(),
    triggerKind: text('trigger_kind', { enum: COWORKER_TRIGGER_KINDS }).notNull(),
    conversationId: uuid('conversation_id'),
    /** The thread the turn answers in; null = a DM's main log. */
    threadRootId: uuid('thread_root_id'),
    /** The message that triggered the turn (mention, DM); null for rhythm/assignment/event triggers. */
    triggerMessageId: uuid('trigger_message_id'),
    requestedByUserId: text('requested_by_user_id'),
    status: text('status', { enum: COWORKER_RUN_STATUSES }).default('queued').notNull(),
    stopReason: text('stop_reason', { enum: COWORKER_STOP_REASONS }),
    costUsd: numeric('cost_usd', { precision: 12, scale: 6 }).default('0').notNull(),
    /** When the trigger happened (the triggering message's time): the queue's order. */
    triggeredAt: timestamp('triggered_at', { withTimezone: true }).defaultNow().notNull(),
    /** Set when a process claims the turn. */
    startedAt: timestamp('started_at', { withTimezone: true }),
    /** A running turn's process beats this; a stale one is recovered as interrupted. */
    heartbeatAt: timestamp('heartbeat_at', { withTimezone: true }),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    error: text('error'),
    /** The rhythm a 'rhythm' run is a slot of (C6). */
    rhythmId: uuid('rhythm_id').references(() => coworkerRhythm.id, { onDelete: 'set null' }),
    /** The assigned task an 'assignment' run works on (C6). */
    taskId: uuid('task_id'),
    /** What queued a proactive run, unique per co-worker: rhythm:<id>:<slot>, task:<id>, task-comment:<id> (C6). */
    triggerKey: text('trigger_key'),
    /** The co-workers that handed this run's work down, in order, origin person excluded (task chains, migration 0174). */
    delegationChain: text('delegation_chain').array().notNull().default(sql`'{}'::text[]`),
  },
  (t) => [
    index('coworker_run_coworker_started_idx').on(t.coworkerUserId, t.startedAt.desc()),
    uniqueIndex('coworker_run_trigger_message_unique').on(t.coworkerUserId, t.triggerMessageId),
    index('coworker_run_thread_idx').on(t.conversationId, t.threadRootId, t.triggeredAt),
    uniqueIndex('coworker_run_trigger_key_unique').on(t.coworkerUserId, t.triggerKey),
    index('coworker_run_task_idx').on(t.taskId, t.triggeredAt),
    check('coworker_run_trigger_kind_check', sql`${t.triggerKind} IN ('mention', 'dm', 'assignment', 'rhythm', 'event')`),
    check('coworker_run_status_check', sql`${t.status} IN ('queued', 'running', 'done', 'failed', 'stopped')`),
    check(
      'coworker_run_stop_reason_check',
      sql`${t.stopReason} IS NULL OR ${t.stopReason} IN ('thread_budget', 'daily_cap', 'model_error', 'post_error', 'turn_error', 'interrupted', 'unavailable', 'not_member', 'task_unavailable')`,
    ),
  ],
)

/**
 * A finished or stopped rhythm/assignment run in a person's "Needs you" (C6, migration 0173): the
 * accountable human's, and for an assignment the assigner's, until they acknowledge it.
 */
export const coworkerRunNotice = pgTable(
  'coworker_run_notice',
  {
    runId: uuid('run_id')
      .notNull()
      .references(() => coworkerRun.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    seenAt: timestamp('seen_at', { withTimezone: true }),
  },
  (t) => [
    primaryKey({ name: 'coworker_run_notice_pk', columns: [t.runId, t.userId] }),
    index('coworker_run_notice_open_idx').on(t.userId, t.createdAt).where(sql`${t.seenAt} IS NULL`),
  ],
)

/** An event kind an admin switched on for a co-worker (C7, migration 0176); no row = off. */
export const coworkerEventSubscription = pgTable(
  'coworker_event_subscription',
  {
    coworkerUserId: text('coworker_user_id').notNull(),
    eventKind: text('event_kind').$type<CoworkerEventKind>().notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ name: 'coworker_event_subscription_pk', columns: [t.coworkerUserId, t.eventKind] }),
    check('coworker_event_subscription_kind_check', sql`${t.eventKind} IN ('channel_message')`),
  ],
)

/**
 * One event routed (0177): the cross-process claim (unique per kind and event id) that makes the
 * assistant's routing call happen once per event, and its outcome. Where it happened and who wrote
 * it only — never the event's content.
 */
export const coworkerEventRoute = pgTable(
  'coworker_event_route',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    eventKind: text('event_kind').$type<CoworkerEventKind>().notNull(),
    eventId: text('event_id').notNull(),
    conversationId: uuid('conversation_id'),
    /** The message's author: the routing call is billed to them. */
    authorUserId: text('author_user_id').notNull(),
    outcome: text('outcome').$type<CoworkerEventRouteOutcome>().notNull(),
    /** Co-workers the event could be for (one observation row each). */
    candidates: integer('candidates').notNull(),
    /** Questions asked in the one call (candidates whose own daily cap was spent are left out). */
    questions: integer('questions').notNull().default(0),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('coworker_event_route_event_unique').on(t.eventKind, t.eventId),
    check('coworker_event_route_kind_check', sql`${t.eventKind} IN ('channel_message')`),
    check('coworker_event_route_outcome_check', sql`${t.outcome} IN ('claimed', 'decided', 'skipped_author_cap', 'skipped_daily_cap', 'failed')`),
    check('coworker_event_route_counts_check', sql`${t.candidates} >= 1 AND ${t.questions} >= 0 AND ${t.questions} <= ${t.candidates}`),
  ],
)

/**
 * One event one co-worker heard (0176): the cross-process claim (unique per co-worker, kind and
 * event id) and its counted outcome. Where it happened only — never the event's content.
 */
export const coworkerEventObservation = pgTable(
  'coworker_event_observation',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    coworkerUserId: text('coworker_user_id').notNull(),
    eventKind: text('event_kind').$type<CoworkerEventKind>().notNull(),
    eventId: text('event_id').notNull(),
    conversationId: uuid('conversation_id'),
    outcome: text('outcome').$type<CoworkerEventOutcome>().notNull(),
    decisionId: uuid('decision_id'),
    runId: uuid('run_id').references(() => coworkerRun.id, { onDelete: 'set null' }),
    /** The routing it was part of (0177); null for rows made before routing. */
    routeId: uuid('route_id').references(() => coworkerEventRoute.id, { onDelete: 'set null' }),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('coworker_event_observation_event_unique').on(t.coworkerUserId, t.eventKind, t.eventId),
    index('coworker_event_observation_recent_idx').on(t.coworkerUserId, t.createdAt),
    check('coworker_event_observation_kind_check', sql`${t.eventKind} IN ('channel_message')`),
    check(
      'coworker_event_observation_outcome_check',
      sql`${t.outcome} IN ('claimed', 'observed', 'queued', 'skipped_rate_limit', 'skipped_daily_cap', 'skipped_author_cap', 'failed')`,
    ),
  ],
)
