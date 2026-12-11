import { bigint, date, doublePrecision, index, integer, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core'

/**
 * The makers' trace hub tables, owned by the module (plan/phase-module-repos.md R4): one row per
 * batch a box sent (the idempotency key), its spans (raw, 90 days) and the daily rollups (kept).
 * Company-level tables (no RLS) on the hub install only.
 *
 * Where they live: core migration 0202 created them in the company schema before module schemas
 * existed, so the hub install already has them with their data; the module reaches them through the
 * SDK's `ctx.data.companyTables()`. Moving them into mod_trace_hub is a later contract release.
 * drizzle.config.ts reads this file too, so drizzle-kit keeps seeing the tables.
 */

/** The makers' hub (migration 0202, T3): used only where the trace-hub module is active. */
export const hubTraceBatches = pgTable(
  'hub_trace_batches',
  {
    installId: uuid('install_id').notNull(),
    batchId: uuid('batch_id').notNull(),
    spanCount: integer('span_count').notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.installId, t.batchId], name: 'hub_trace_batches_pk' })],
)

export const hubTraceSpans = pgTable(
  'hub_trace_spans',
  {
    installId: uuid('install_id').notNull(),
    batchId: uuid('batch_id').notNull(),
    traceId: uuid('trace_id').notNull(),
    spanId: uuid('span_id').notNull(),
    parentId: uuid('parent_id'),
    kind: text('kind').notNull(),
    runKind: text('run_kind'),
    tool: text('tool'),
    logContext: text('log_context'),
    model: text('model'),
    providerKind: text('provider_kind'),
    tokensIn: integer('tokens_in'),
    tokensOut: integer('tokens_out'),
    costUsd: doublePrecision('cost_usd'),
    durationMs: integer('duration_ms'),
    attempt: integer('attempt'),
    startOffsetMs: integer('start_offset_ms').notNull(),
    outcome: text('outcome').notNull(),
    errorCode: text('error_code'),
    auditClass: text('audit_class'),
    via: text('via'),
    appVersion: text('app_version').notNull(),
    eeVersion: text('ee_version'),
    day: date('day').notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.installId, t.spanId], name: 'hub_trace_spans_pk' }),
    index('hub_trace_spans_day_idx').on(t.day),
    index('hub_trace_spans_trace_idx').on(t.installId, t.traceId),
  ],
)

/** Daily rollups, kept indefinitely; '' stands for "none" in the key columns. */
export const hubTraceDaily = pgTable(
  'hub_trace_daily',
  {
    day: date('day').notNull(),
    kind: text('kind').notNull(),
    tool: text('tool').default('').notNull(),
    model: text('model').default('').notNull(),
    logContext: text('log_context').default('').notNull(),
    appVersion: text('app_version').notNull(),
    spans: integer('spans').notNull(),
    errors: integer('errors').notNull(),
    installs: integer('installs').notNull(),
    p50Ms: integer('p50_ms'),
    p95Ms: integer('p95_ms'),
    tokensIn: bigint('tokens_in', { mode: 'number' }).notNull(),
    tokensOut: bigint('tokens_out', { mode: 'number' }).notNull(),
    costUsd: doublePrecision('cost_usd').notNull(),
  },
  (t) => [primaryKey({ columns: [t.day, t.kind, t.tool, t.model, t.logContext, t.appVersion], name: 'hub_trace_daily_pk' })],
)
