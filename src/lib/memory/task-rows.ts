import type { MyWorkItem } from '../core-modules/memory/my-work-tools'
import type { AssignedTaskView } from '$lib/server/memory/assigned-tasks/service'

/**
 * Memory › Tasks (owner 2026-12-20): one list over the task stores that stay separate underneath —
 * the person's own task thoughts (the timeline's rows), tasks assigned between members
 * (assigned_tasks) and work from other places (handovers, follow-ups, reminders; memory.my_work).
 * This is the structure only: which segment (To do / Overdue / Done) a row is in, from its status and
 * due day, and which group (a project, the Inbox, dates from notes, other places) it sits under.
 */

export type TaskSegment = 'todo' | 'overdue' | 'done'

/** A task group: a project, the Inbox (no project), dated items from notes, or other places. */
export type TaskGroupKey = { kind: 'project'; id: string; label: string } | { kind: 'inbox' } | { kind: 'dates' } | { kind: 'elsewhere' }

type RowBase = { key: string; title: string; segment: TaskSegment; when: string | null }
export type AssignedTaskRow = RowBase & { kind: 'assigned'; task: AssignedTaskView }
export type ExternalTaskRow = RowBase & { kind: 'external'; item: MyWorkItem }
/** A row of the Tasks list that is not one of the person's own task thoughts. */
export type TaskExtraRow = AssignedTaskRow | ExternalTaskRow

/** The other places memory.my_work reads that are not a task store of their own here. */
export const ELSEWHERE_SOURCES = ['handover', 'follow_up', 'reminder'] as const

function dayKeyIn(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)
}

/**
 * Open work is overdue once its due moment has passed: a calendar day (YYYY-MM-DD) after that day
 * ends in the person's time zone, an instant once it is in the past. Undated work is never overdue.
 */
export function segmentOf(status: 'open' | 'done', due: string | null, now: Date, timeZone: string): TaskSegment {
  if (status === 'done') return 'done'
  if (!due) return 'todo'
  if (due.length === 10) return due < dayKeyIn(now, timeZone) ? 'overdue' : 'todo'
  const ms = Date.parse(due)
  return Number.isFinite(ms) && ms < now.getTime() ? 'overdue' : 'todo'
}

/** Tasks assigned between members, as rows: to me (`assignedToMe`) or by me (`assignedByMe`). */
export function assignedTaskRows(tasks: AssignedTaskView[], now: Date, timeZone: string): AssignedTaskRow[] {
  return tasks.map((task) => ({
    kind: 'assigned',
    key: `assigned:${task.id}`,
    title: task.title,
    segment: segmentOf(task.status, task.dueOn, now, timeZone),
    when: task.dueOn,
    task,
  }))
}

/** Handovers, follow-ups and due reminders (memory.my_work lists only open ones). */
export function externalTaskRows(items: MyWorkItem[], now: Date, timeZone: string): ExternalTaskRow[] {
  return items
    .filter((item) => (ELSEWHERE_SOURCES as readonly string[]).includes(item.source))
    .map((item) => ({
      kind: 'external',
      key: `${item.source}:${item.id}`,
      title: item.title,
      segment: segmentOf('open', item.when, now, timeZone),
      when: item.when,
      item,
    }))
}

/** Case-insensitive title match; an empty query keeps everything. */
export function matchesSearch(title: string, query: string): boolean {
  const q = query.trim().toLowerCase()
  return q === '' || title.toLowerCase().includes(q)
}

export type TaskGroup<O> = { key: string; group: TaskGroupKey; own: O[]; extra: TaskExtraRow[] }

function groupKeyString(g: TaskGroupKey): string {
  return g.kind === 'project' ? `project:${g.id}` : g.kind
}

/**
 * Groups one segment's rows: projects first (in the order their first row comes), then the Inbox
 * (tasks in no project), then dated items read from notes that are not tasks and sit in no project,
 * then work from other places. Rows keep their order inside a group.
 */
export function groupTaskRows<O extends { projectEntityId: string | null; projectLabel: string | null }>(
  own: O[],
  extra: TaskExtraRow[],
  isTask: (item: O) => boolean,
): TaskGroup<O>[] {
  const projects = new Map<string, TaskGroup<O>>()
  const inbox: TaskGroup<O> = { key: 'inbox', group: { kind: 'inbox' }, own: [], extra: [] }
  const dates: TaskGroup<O> = { key: 'dates', group: { kind: 'dates' }, own: [], extra: [] }
  const elsewhere: TaskGroup<O> = { key: 'elsewhere', group: { kind: 'elsewhere' }, own: [], extra: [] }
  const projectGroup = (id: string, label: string) => {
    let g = projects.get(id)
    if (!g) {
      const group: TaskGroupKey = { kind: 'project', id, label }
      g = { key: groupKeyString(group), group, own: [], extra: [] }
      projects.set(id, g)
    }
    return g
  }
  for (const item of own) {
    if (item.projectEntityId) projectGroup(item.projectEntityId, item.projectLabel ?? '').own.push(item)
    else if (isTask(item)) inbox.own.push(item)
    else dates.own.push(item)
  }
  for (const row of extra) {
    if (row.kind === 'external') elsewhere.extra.push(row)
    else if (row.task.project) projectGroup(row.task.project.id, row.task.project.label).extra.push(row)
    else inbox.extra.push(row)
  }
  return [...projects.values(), inbox, dates, elsewhere].filter((g) => g.own.length + g.extra.length > 0)
}
