import {
  bigint,
  boolean,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core'

/**
 * Kernel tables (Phase 0) — principals, append-only audit events, module
 * activation state, and approval requests. Not yet wired into schema.ts /
 * repositories; consumed by src/lib/kernel stores in a later phase.
 */

export const kernelPrincipals = pgTable('kernel_principals', {
  id: text('id').primaryKey(),
  kind: text('kind', { enum: ['human', 'agent', 'service'] }).notNull(),
  displayName: text('display_name'),
  roles: text('roles').array().notNull(),
  apiKeyHash: text('api_key_hash'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
})

/** Append-only audit log — no unique constraint on ts. */
export const kernelEvents = pgTable('kernel_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  ts: timestamp('ts', { withTimezone: true }).defaultNow().notNull(),
  type: text('type').notNull(),
  principalId: text('principal_id'),
  source: text('source'),
  payload: jsonb('payload').notNull(),
})

/**
 * The official modules the loader runs (plan/phase-module-releases.md §9): per module, the
 * version boot loads and the one a rollback goes back to. No row = the DISTRIBUTION version.
 * Bookkeeping of their migrations lives in drizzle.__ee_module_migrations (migration 0206).
 */
export const kernelOfficialModules = pgTable('kernel_official_modules', {
  id: text('id').primaryKey(),
  version: text('version').notNull(),
  previousVersion: text('previous_version'),
  installedAt: timestamp('installed_at', { withTimezone: true }).defaultNow().notNull(),
  installedBy: text('installed_by'),
})

export const kernelModuleActivations = pgTable('kernel_module_activations', {
  moduleId: text('module_id').primaryKey(),
  active: boolean('active').default(false).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
})

export const kernelApprovals = pgTable('kernel_approvals', {
  id: uuid('id').primaryKey().defaultRandom(),
  toolName: text('tool_name').notNull(),
  input: jsonb('input').notNull(),
  principalId: text('principal_id').notNull(),
  status: text('status', { enum: ['pending', 'approved', 'denied'] }).notNull(),
  decidedBy: text('decided_by'),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  /** Migration 0143: when an always-ask tool ran on this approval (one approval, one call). */
  consumedAt: timestamp('consumed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
})

/** Company-wide approval mode (migration 0090): single row id='company', seeded 'ask'. */
export const kernelApprovalMode = pgTable('kernel_approval_mode', {
  id: text('id').primaryKey().default('company'),
  mode: text('mode', { enum: ['ask', 'reasonable', 'allow_all'] }).notNull(),
  updatedBy: text('updated_by').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
})

/**
 * The company's own modules (migration 0179, plan/phase-upgrades-u2.md §4.6):
 * one row per module, its deployed manifest/receipt/commit and the kernel's
 * state (src/lib/kernel/module-host/types.ts ModuleRecord).
 */
export const kernelModules = pgTable('kernel_modules', {
  id: text('id').primaryKey(),
  ownerUserId: text('owner_user_id').notNull(),
  /** Made on this server, or installed from the module store (migration 0305). */
  origin: text('origin', { enum: ['own', 'store'] }).default('own').notNull(),
  manifest: jsonb('manifest'),
  receipt: jsonb('receipt'),
  commit: text('commit'),
  bundleSha256: text('bundle_sha256'),
  state: text('state', {
    enum: ['unpublished', 'publishing', 'deploying', 'connecting', 'running', 'failed', 'off'],
  }).notNull(),
  reason: text('reason'),
  stateSince: timestamp('state_since', { withTimezone: true }).notNull(),
  firstDeployedAt: timestamp('first_deployed_at', { withTimezone: true }),
  deployedFrom: text('deployed_from', {
    enum: ['unpublished', 'publishing', 'deploying', 'connecting', 'running', 'failed', 'off'],
  }),
  deployedBy: text('deployed_by'),
  pendingDeploy: jsonb('pending_deploy').$type<{ commit: string; by: string; at: string; widens?: string[] }>(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
})

/** Every receipted (published) commit of a company module (migration 0179). */
export const kernelModuleVersions = pgTable(
  'kernel_module_versions',
  {
    moduleId: text('module_id').notNull(),
    commit: text('commit').notNull(),
    version: text('version').notNull(),
    bundleSha256: text('bundle_sha256').notNull(),
    manifest: jsonb('manifest').notNull(),
    receipt: jsonb('receipt').notNull(),
    publishedAt: timestamp('published_at', { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ name: 'kernel_module_versions_pk', columns: [t.moduleId, t.commit] })],
)

/** Event delivery per company module (migration 0179, §4.4). */
export const kernelModuleEventCursor = pgTable('kernel_module_event_cursor', {
  moduleId: text('module_id').primaryKey(),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
  lastTs: timestamp('last_ts', { withTimezone: true }),
  lastId: uuid('last_id'),
  attempts: integer('attempts').default(0).notNull(),
  failingSince: timestamp('failing_since', { withTimezone: true }),
  nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }),
  /** Why the head event failed last; null while delivery is healthy (migration 0285). */
  lastError: text('last_error'),
  /** Events dropped after failing for the give-up time (migration 0285). */
  dropped: integer('dropped').default(0).notNull(),
})

/** The owner's one-time module sharing OK (migration 0179, §6.6): one row, id 'company'. */
export const kernelModuleSharing = pgTable('kernel_module_sharing', {
  id: text('id').primaryKey().default('company'),
  acceptedBy: text('accepted_by').notNull(),
  acceptedAt: timestamp('accepted_at', { withTimezone: true }).defaultNow().notNull(),
})

/** Company export runs (migration 0168, plan/phase-export.md X1); the archive is <state dir>/exports/<id>.zip. */
export const companyExport = pgTable('company_export', {
  id: uuid('id').primaryKey().defaultRandom(),
  requestedBy: text('requested_by').notNull(),
  status: text('status', { enum: ['pending', 'running', 'done', 'failed', 'deleted'] }).notNull().default('pending'),
  bytes: bigint('bytes', { mode: 'number' }),
  summary: jsonb('summary').$type<CompanyExportSummary>(),
  error: text('error'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  startedAt: timestamp('started_at', { withTimezone: true }),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
})

/**
 * Company imports (migration 0289, plan/phase-export.md X4): an export archive brought into this
 * install; the archive is <state dir>/imports/<id>.zip. `people` are the exported persons (from the
 * archive), `assignments` the admin's exported person → member map (src/lib/server/import/company/).
 */
export const companyImport = pgTable('company_import', {
  id: uuid('id').primaryKey().defaultRandom(),
  requestedBy: text('requested_by').notNull(),
  status: text('status', { enum: ['uploaded', 'queued', 'running', 'done', 'failed', 'deleted'] }).notNull().default('uploaded'),
  bytes: bigint('bytes', { mode: 'number' }),
  source: jsonb('source').$type<CompanyImportSource>().notNull(),
  people: jsonb('people').$type<CompanyImportPerson[]>().notNull().default([]),
  assignments: jsonb('assignments').$type<Record<string, string>>().notNull().default({}),
  progress: jsonb('progress').$type<CompanyImportProgress>(),
  report: jsonb('report').$type<CompanyImportReport>(),
  error: text('error'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  startedAt: timestamp('started_at', { withTimezone: true }),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
})

/** What the archive's manifest says about where it came from. */
export type CompanyImportSource = { format: number; company: string | null; exportedAt: string; appVersion: string; embeddingModel: string | null }
/** An exported person (a human user row of the archive). */
export type CompanyImportPerson = { id: string; name: string; email: string; role: string }
export type CompanyImportProgress = { phase: 'tables' | 'files' | 'finishing' | 'graph'; table: string | null; tablesDone: number; tablesTotal: number; rows: number }
export type CompanyImportReport = {
  tables: { table: string; rows: number; skipped: number; duplicates: number; unlinked: number }[]
  vectors: { reused: number; reembed: number; tables: { table: string; action: 'reuse' | 'reembed'; reason: string }[] }
  /**
   * Rows whose vectors another model made, per table, embedded again by the import's re-embed jobs
   * (import/company/reembed.ts): `queued` when the import finished, `done` as the jobs go.
   * brain_content is not here: its items are compiled again by the graph compiler.
   */
  reembedding: Record<string, { queued: number; done: number }>
  /** The company graph's AGE projection, rebuilt from the imported tables (brain/graph/rebuild.ts). */
  graph: { contents: number; entities: number }
  files: number
  /** Not imported: this install's own setup (members, settings, modules…), per table with its exported row count. */
  keptOwn: { table: string; rows: number }[]
  /** Rows skipped because a secret they need was not exported (connect again), and everything that depends on them. */
  reconnect: { table: string; rows: number; reason: string }[]
  /** Other rows left out, with why (a row they point at is not in the export, an envelope only the old install could open). */
  skipped: { table: string; rows: number; reason: string }[]
}

export type CompanyExportSummary = {
  tables: number
  rows: number
  privateRows: number
  files: number
  excluded: number
  /** The embedding model that made the exported vectors (absent on exports before 2026-12-04). */
  embeddingModel?: string | null
  vectorTables?: number
  /** Open formats (export format 2): .eml files, mail attachments, .ics calendars, vCards, app database dumps. */
  mailMessages?: number
  mailAttachments?: number
  calendars?: number
  contacts?: number
  appDatabases?: number
}
