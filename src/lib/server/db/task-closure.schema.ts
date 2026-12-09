import { boolean, index, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core'

/**
 * Task closures + applause (migration 0257, plan/phase-projects-gtd.md): one row per completed task
 * from every store. Company-level tables (no RLS), like assigned_tasks: every member reads the
 * counts; the service (src/lib/server/tasks/closures.ts) never returns the title of a row that is
 * not shared. `titleEncrypted` is company-sealed and only set when `shared`.
 */

export const TASK_STORES = ['thought', 'assigned', 'agent'] as const
export type TaskStore = (typeof TASK_STORES)[number]

export const taskClosure = pgTable(
  'task_closure',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    principalId: text('principal_id').notNull(),
    closedAt: timestamp('closed_at', { withTimezone: true }).notNull(),
    taskStore: text('task_store', { enum: TASK_STORES }).notNull(),
    taskRef: text('task_ref').notNull(),
    projectEntityId: uuid('project_entity_id'),
    shared: boolean('shared').default(false).notNull(),
    titleEncrypted: text('title_encrypted'),
  },
  (t) => [
    unique('task_closure_task_unique').on(t.taskStore, t.taskRef),
    index('task_closure_closed_at_idx').on(t.closedAt),
    index('task_closure_principal_closed_at_idx').on(t.principalId, t.closedAt),
  ],
)

export const taskApplause = pgTable(
  'task_applause',
  {
    closureId: uuid('closure_id')
      .notNull()
      .references(() => taskClosure.id, { onDelete: 'cascade' }),
    principalId: text('principal_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [unique('task_applause_unique').on(t.closureId, t.principalId)],
)
