import type { DraftRow } from './draft-store'
import type { InboxDeps } from './service'
import type { TriageView } from './triage-store'
import { InboxError } from './errors'
import { getMessage } from './service'

/**
 * What was read ahead about a mail, for the people who read its mailbox, and the one click that turns
 * a to-do into the person's own task. Nothing becomes a task by itself.
 */

/** Only for ids of mail the caller already got through the inbox service. */
export function triageOf(deps: InboxDeps, messages: Array<{ id: string }>): Promise<Map<string, TriageView>> {
  return deps.triage.getMany(messages.map((m) => m.id))
}

/** The AI's prepared replies by the mail they answer; same rule as triageOf. */
export async function preparedReplies(deps: InboxDeps, messages: Array<{ id: string }>): Promise<Map<string, DraftRow>> {
  const drafts = await deps.drafts.forParents(messages.map((m) => m.id))
  return new Map(drafts.filter((d) => d.origin === 'ai').map((d) => [d.parentId!, d]))
}

/** The list's mark: something to do that nobody has made a task of yet. */
export const needsAction = (t: TriageView | undefined): boolean => t?.needsAction === true && t.todos.some((x) => x.takenBy === null)

const NO_TODO = 'No such to-do.'

export async function todoToTask(
  deps: InboxDeps,
  userId: string,
  todoId: string,
  /** The existing task tool, as this person. */
  createTask: (title: string) => Promise<{ taskId: string }>,
): Promise<{ todoId: string; taskId: string }> {
  const todo = await deps.triage.getTodo(todoId)
  if (!todo) throw new InboxError('not_found', NO_TODO)
  try {
    await getMessage(deps, userId, todo.messageId)
  } catch (err) {
    if (err instanceof InboxError && err.code === 'not_found') throw new InboxError('not_found', NO_TODO)
    throw err
  }
  if (!(await deps.triage.takeTodo(todo.id, userId, deps.now?.() ?? new Date()))) {
    throw new InboxError('taken', 'Someone already made a task of this.')
  }
  let taskId: string
  try {
    ;({ taskId } = await createTask(todo.text))
  } catch (err) {
    await deps.triage.releaseTodo(todo.id)
    throw err
  }
  await deps.triage.setTodoTask(todo.id, taskId)
  return { todoId: todo.id, taskId }
}
