import { m } from '$lib/paraglide/messages.js'
import { getLocale } from '$lib/paraglide/runtime'
import type { AssignedTaskView } from '$lib/server/memory/assigned-tasks/service'

/**
 * How an assigned task reads on the dashboard's Needs you and in Memory ›
 * Tasks: who gave it to whom, its due day and what is new for the viewer.
 */

const dayFormats = new Map<string, Intl.DateTimeFormat>()
function dayFormat(): Intl.DateTimeFormat {
  const locale = getLocale() === 'de' ? 'de-DE' : 'en-GB'
  let f = dayFormats.get(locale)
  if (!f) {
    f = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
    dayFormats.set(locale, f)
  }
  return f
}

/** "due 21 Nov 2026" — the stored calendar day as is (no time zone shift); null without a due day. */
export function dueLabel(dueOn: string | null): string | null {
  return dueOn ? m.memory_assigned_due({ day: dayFormat().format(new Date(`${dueOn}T00:00:00Z`)) }) : null
}

/** "From Alex" for the assignee, "To Ony" for the assigner. */
export function partyLabel(task: Pick<AssignedTaskView, 'role' | 'assigner' | 'assignee'>): string {
  return task.role === 'assignee' ? m.memory_assigned_from({ name: task.assigner.name }) : m.memory_assigned_to({ name: task.assignee.name })
}

/** The unseen update in one line ("Ony completed 'X'"); null when nothing is new for the viewer. */
export function updateLine(task: Pick<AssignedTaskView, 'title' | 'update' | 'assigner' | 'assignee' | 'role'>): string | null {
  if (!task.update) return null
  const other = task.role === 'assignee' ? task.assigner.name : task.assignee.name
  switch (task.update.kind) {
    case 'assigned':
      return m.memory_assigned_update_assigned({ name: task.assigner.name, title: task.title })
    case 'completed':
      return m.memory_assigned_update_completed({ name: task.assignee.name, title: task.title })
    case 'commented':
      return m.memory_assigned_update_commented({ name: other, title: task.title })
  }
}

/** The meta line under a task's title: who, when due, and whether it is done. */
export function metaLine(task: Pick<AssignedTaskView, 'role' | 'assigner' | 'assignee' | 'dueOn' | 'status' | 'createdVia'>): string {
  return [
    partyLabel(task),
    task.createdVia === 'assistant' ? m.memory_assigned_via_assistant() : null,
    dueLabel(task.dueOn),
    task.status === 'done' ? m.memory_assigned_meta_done() : null,
  ]
    .filter(Boolean)
    .join(' · ')
}
