import type { DraftStore } from './draft-store'
import type { TodoRow, TriageRow, TriageStore } from './triage-store'

/** In-memory TriageStore for unit tests (same semantics as the DB store). */
export function memoryTriageStore(drafts: DraftStore): TriageStore & { rows: Map<string, TriageRow>; todos: Map<string, TodoRow> } {
  const rows = new Map<string, TriageRow>()
  const todos = new Map<string, TodoRow>()
  const patch = (id: string, p: Partial<TodoRow>) => {
    const t = todos.get(id)
    if (!t) throw new Error(`inbox to-do ${id} not found`)
    todos.set(id, { ...t, ...p })
  }
  return {
    rows,
    todos,
    async save(row, list) {
      if (rows.has(row.messageId)) return
      rows.set(row.messageId, structuredClone(row))
      for (const t of list) todos.set(t.id, structuredClone(t))
    },
    async getMany(ids) {
      return new Map(
        ids.flatMap((id) => {
          const r = rows.get(id)
          if (!r) return []
          const mine = [...todos.values()].filter((t) => t.messageId === id).sort((a, b) => a.position - b.position)
          return [[id, structuredClone({ ...r, todos: mine })] as const]
        }),
      )
    },
    async getTodo(id) {
      return structuredClone(todos.get(id) ?? null)
    },
    async takeTodo(id, userId, at) {
      const t = todos.get(id)
      if (!t || t.takenBy !== null) return false
      patch(id, { takenBy: userId, takenAt: at })
      return true
    },
    async setTodoTask(id, taskId) {
      patch(id, { taskId })
    },
    async finishReply(messageId, draft) {
      const r = rows.get(messageId)
      if (r?.replyState !== 'wanted') return false
      rows.set(messageId, { ...r, replyState: 'done' })
      if (draft) await drafts.insert(draft, [])
      return true
    },
    async releaseTodo(id) {
      patch(id, { takenBy: null, takenAt: null })
    },
  }
}
