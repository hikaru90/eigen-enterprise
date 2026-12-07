import type { DraftRow } from './draft-store'
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { AppDatabase } from '$lib/server/db/context'
import { inboxDrafts, inboxMessages, inboxTodos, inboxTriage } from '$lib/server/db/inbox.schema'
import { INBOX_NOTIFY_CHANNEL } from './store'

/** Persistence of what was read ahead about arrived mail (migration 0251). Access is decided in ./todos.ts. */

export type TriageRow = {
  messageId: string
  /** Null = the mailbox's to-dos/summary switch was off when the mail arrived. */
  needsAction: boolean | null
  /** Null = the mailbox's prepared-replies switch was off. */
  needsReply: boolean | null
  summary: string | null
  replyState: 'none' | 'wanted' | 'done'
  createdAt: Date
}
export type TodoRow = {
  id: string
  messageId: string
  position: number
  text: string
  takenBy: string | null
  takenAt: Date | null
  taskId: string | null
}
export type TriageView = TriageRow & { todos: TodoRow[] }

export type TriageStore = {
  /** Once per mail: a second save changes nothing. Notifies INBOX_NOTIFY_CHANNEL. */
  save(row: TriageRow, todos: TodoRow[]): Promise<void>
  /** Absent = not read (yet). To-dos by position. */
  getMany(messageIds: string[]): Promise<Map<string, TriageView>>
  getTodo(id: string): Promise<TodoRow | null>
  /** Takes an untaken to-do for this person; false when someone already did. */
  takeTodo(id: string, userId: string, at: Date): Promise<boolean>
  setTodoTask(id: string, taskId: string): Promise<void>
  /** The task could not be made: the to-do is open again. */
  releaseTodo(id: string): Promise<void>
  /**
   * The wanted reply is settled, once: with the prepared draft (stored in the same transaction), or
   * null when none is needed any more. False when it already was.
   */
  finishReply(messageId: string, draft: DraftRow | null): Promise<boolean>
}

export function dbTriageStore(db: AppDatabase): TriageStore {
  const notifyFor = (messageId: string) =>
    sql`select pg_notify(${INBOX_NOTIFY_CHANNEL}, ${inboxMessages.mailboxId}::text) from ${inboxMessages} where ${inboxMessages.id} = ${messageId}`
  const changeTodo = async (id: string, set: Partial<Pick<TodoRow, 'takenBy' | 'takenAt' | 'taskId'>>, onlyOpen = false) =>
    db.transaction(async (tx) => {
      const [row] = await tx
        .update(inboxTodos)
        .set(set)
        .where(and(eq(inboxTodos.id, id), onlyOpen ? isNull(inboxTodos.takenBy) : undefined))
        .returning({ messageId: inboxTodos.messageId })
      if (row) await tx.execute(notifyFor(row.messageId))
      return row !== undefined
    })
  return {
    async save(row, todos) {
      await db.transaction(async (tx) => {
        const made = await tx.insert(inboxTriage).values(row).onConflictDoNothing().returning({ id: inboxTriage.messageId })
        if (made.length === 0) return
        if (todos.length > 0) await tx.insert(inboxTodos).values(todos)
        await tx.execute(notifyFor(row.messageId))
      })
    },
    async getMany(messageIds) {
      if (messageIds.length === 0) return new Map()
      const [rows, todos] = await Promise.all([
        db.select().from(inboxTriage).where(inArray(inboxTriage.messageId, messageIds)),
        db.select().from(inboxTodos).where(inArray(inboxTodos.messageId, messageIds)).orderBy(asc(inboxTodos.position)),
      ])
      return new Map(rows.map((r) => [r.messageId, { ...r, todos: todos.filter((t) => t.messageId === r.messageId) }]))
    },
    async getTodo(id) {
      const [r] = await db.select().from(inboxTodos).where(eq(inboxTodos.id, id)).limit(1)
      return r ?? null
    },
    takeTodo: (id, userId, at) => changeTodo(id, { takenBy: userId, takenAt: at }, true),
    async setTodoTask(id, taskId) {
      if (!(await changeTodo(id, { taskId }))) throw new Error(`inbox to-do ${id} not found`)
    },
    async releaseTodo(id) {
      await changeTodo(id, { takenBy: null, takenAt: null })
    },
    async finishReply(messageId, draft) {
      return db.transaction(async (tx) => {
        const done = await tx
          .update(inboxTriage)
          .set({ replyState: 'done' })
          .where(and(eq(inboxTriage.messageId, messageId), eq(inboxTriage.replyState, 'wanted')))
          .returning({ id: inboxTriage.messageId })
        if (done.length === 0) return false
        if (draft) await tx.insert(inboxDrafts).values(draft)
        await tx.execute(notifyFor(messageId))
        return true
      })
    },
  }
}
