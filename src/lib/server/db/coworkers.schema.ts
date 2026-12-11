import { sql } from 'drizzle-orm'
import { boolean, check, index, integer, numeric, pgTable, primaryKey, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core'
import { user } from './auth.schema'

/**
 * AI co-workers' identity and the org chart (migration 0170, plan/phase-ai-coworkers.md §4): core,
 * because a co-worker is a principal and the org chart seats people too (plan/progress.md,
 * co-workers step 1). The co-workers module writes them through the host's identity service.
 * Company-level tables (no RLS, like member_group): every member reads the org
 * chart and the co-workers; writes go through the coworkers.* / org.* registry
 * tools, which decide who may.
 */

/** One seat in the company-wide org chart: people and co-workers alike. Cycles are refused in the service. */
export const orgPosition = pgTable(
  'org_position',
  {
    userId: text('user_id')
      .primaryKey()
      .references(() => user.id, { onDelete: 'cascade' }),
    title: text('title'),
    reportsToUserId: text('reports_to_user_id').references(() => user.id, { onDelete: 'set null' }),
    accountabilities: text('accountabilities').array().notNull().default(sql`'{}'`),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    updatedBy: text('updated_by').notNull(),
  },
  (t) => [
    index('org_position_reports_to_idx').on(t.reportsToUserId),
    check('org_position_not_self', sql`${t.reportsToUserId} IS NULL OR ${t.reportsToUserId} <> ${t.userId}`),
  ],
)

/**
 * Ordered reporting edges for multi-manager reporting (migration 0182).
 * org_position.reports_to_user_id stays synced to position 0.
 */
export const orgPositionReport = pgTable(
  'org_position_report',
  {
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    reportsToUserId: text('reports_to_user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    position: integer('position').default(0).notNull(),
  },
  (t) => [
    primaryKey({ name: 'org_position_report_pk', columns: [t.userId, t.reportsToUserId] }),
    index('org_position_report_manager_idx').on(t.reportsToUserId),
    check('org_position_report_not_self', sql`${t.userId} <> ${t.reportsToUserId}`),
  ],
)

/**
 * A co-worker's role card and runtime settings (user.kind = 'coworker'). Removing a
 * co-worker keeps its user row (what it authored stays attributed): removed_at is set
 * and it is switched off for good.
 */
export const coworkerProfile = pgTable(
  'coworker_profile',
  {
    userId: text('user_id')
      .primaryKey()
      .references(() => user.id, { onDelete: 'cascade' }),
    slug: text('slug').notNull(),
    /** The role prompt: what it cares about, what it pushes back on. */
    lens: text('lens').notNull(),
    /** A chat-slot model of the curated pool ($lib/server/llm/model-pool.ts), validated on write. */
    modelId: text('model_id').notNull(),
    enabled: boolean('enabled').default(true).notNull(),
    dailyCapUsd: numeric('daily_cap_usd', { precision: 12, scale: 4 }).notNull(),
    templateId: text('template_id'),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    removedAt: timestamp('removed_at', { withTimezone: true }),
    removedBy: text('removed_by'),
  },
  (t) => [
    uniqueIndex('coworker_profile_slug_unique').on(t.slug),
    check('coworker_profile_daily_cap_positive', sql`${t.dailyCapUsd} > 0`),
    check('coworker_profile_removed_is_disabled', sql`${t.removedAt} IS NULL OR ${t.enabled} = false`),
  ],
)

/**
 * The co-workers' run and event tables (coworker_run, coworker_rhythm, coworker_run_notice,
 * coworker_event_*) are the module's: adopted into mod_coworkers (modules/coworkers/schema.ts).
 * Their closed sets are published by the module; the core's readers (traces) take them from there.
 */
export {
  COWORKER_EVENT_KINDS,
  COWORKER_EVENT_OUTCOMES,
  COWORKER_EVENT_ROUTE_OUTCOMES,
  COWORKER_RUN_STATUSES,
  COWORKER_STOP_REASONS,
  COWORKER_TRIGGER_KINDS,
  type CoworkerEventKind,
  type CoworkerEventOutcome,
  type CoworkerEventRouteOutcome,
  type CoworkerRunStatus,
  type CoworkerStopReason,
  type CoworkerTriggerKind,
} from '../../../../contracts/sdk/official/published/coworkers/ports'
