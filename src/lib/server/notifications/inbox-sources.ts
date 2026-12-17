import type { InboxDeps, InboxSourceItem } from './inbox'
import { doneKey } from '$lib/dashboard/needs-you-done'
import type { MessagesChat } from '$lib/ports/messages'
import { questionHref } from '$lib/server/memory/team-questions/service'

/**
 * The inbox's sources (see inbox.ts), mapped structurally: which source an item
 * comes from decides its kind; the words are fixed per kind and status.
 * Due reminders are a source (Contribute a9c7441f: the in-app side of a reminder's alarm).
 * Handover entries are not a source (the feature is being removed).
 */

type Person = { id: string; name: string }
type TaskLike = { id: string; title: string; assigner: Person; assignee: Person; createdAt: string; update: { kind: string; at: string } | null }

export type InboxSourceData = {
  /** The person's due reminders, not snoozed (Memory › Reminders, needsYouReminders). */
  reminders: Array<{ id: string; title: string; note: string; due: { oldestAt: string; latestAt: string; count: number } | null }>
  /** What the person ticked off in Needs you (dashboard.inbox_done): a question ticked off there leaves the bell too. */
  done: ReadonlySet<string>
  /** Team questions for the person (questions.list for_me). */
  questions: Array<{ id: string; text: string; author: Person; createdAt: string }>
  /** Needs you tasks (tasks given to the person; news on the ones they gave out). */
  tasks: { assignedToMe: TaskLike[]; updates: TaskLike[] }
  /** AI co-workers' finished or stopped runs (coworkers.needs_you). */
  notices: Array<{ run: { id: string; status: string }; coworker: Person; at: string; href: string }>
  /** Mentions of the person in channels they may see (modules/messages/mentions.ts). */
  mentions: Array<{ messageId: string; conversationId: string; parentId: string | null; where: string; author: Person; body: string; at: string }>
}

const REMINDERS_HREF = '/m/memory/reminders'
const TASKS_HREF = '/m/memory/projects#assigned'
const ASSIGNER_NEWS: Record<string, string> = { completed: 'completed your task', commented: 'commented on your task' }

export function inboxItemsFrom(data: InboxSourceData): InboxSourceItem[] {
  const questions = data.questions.filter((q) => !data.done.has(doneKey('question', q.id))).map((q) => ({
    key: `question:${q.id}`,
    kind: 'question' as const,
    title: `${q.author.name} asks`,
    detail: q.text,
    href: questionHref(q.id),
    at: q.createdAt,
  }))
  const given = data.tasks.assignedToMe.map((t) => {
    const at = t.update?.at ?? t.createdAt
    return { key: `task:${t.id}:${at}`, kind: 'task' as const, title: `${t.assigner.name} gave you a task`, detail: t.title, href: TASKS_HREF, at }
  })
  const news = data.tasks.updates.flatMap((t) => {
    if (!t.update) return []
    const verb = ASSIGNER_NEWS[t.update.kind]
    if (!verb) throw new Error(`Unknown task update kind: ${t.update.kind}`)
    return [{ key: `task:${t.id}:${t.update.at}`, kind: 'task_update' as const, title: `${t.assignee.name} ${verb}`, detail: t.title, href: TASKS_HREF, at: t.update.at }]
  })
  const notices = data.notices.map((n) => ({
    key: `coworker:${n.run.id}`,
    kind: 'coworker' as const,
    title: `${n.coworker.name} ${n.run.status === 'done' ? 'finished' : n.run.status}`,
    detail: 'A result is waiting on you',
    href: n.href,
    at: n.at,
  }))
  const mentions = data.mentions.map((m) => ({
    key: `mention:${m.messageId}`,
    kind: 'mention' as const,
    title: `${m.author.name} mentioned you in ${m.parentId ? 'a thread in ' : ''}${m.where}`,
    detail: m.body.replace(/\s+/g, ' ').trim(),
    href: `/messages?c=${encodeURIComponent(m.conversationId)}${m.parentId ? `&t=${encodeURIComponent(m.parentId)}` : ''}`,
    at: m.at,
  }))
  const reminders = data.reminders.flatMap((r) => {
    if (!r.due) return []
    const open = r.due.count > 1 ? ` (${r.due.count} open)` : ''
    return [{ key: `reminder:${r.id}:${r.due.latestAt}`, kind: 'reminder' as const, title: `Reminder: ${r.title}`, detail: `${r.note || r.title}${open}`, href: REMINDERS_HREF, at: r.due.latestAt }]
  })
  return [...reminders, ...questions, ...given, ...news, ...notices, ...mentions]
}

/** The live sources: the same services the dashboard's Needs you and Memory › Questions read. */
export async function liveInboxSources(userId: string): Promise<InboxSourceItem[]> {
  const [{ listQuestions }, { teamQuestionDeps }, { needsYouTasks }, { assignedTaskDeps }, { coworkerNoticesFor }] = await Promise.all([
    import('$lib/server/memory/team-questions/service'),
    import('$lib/server/memory/team-questions/live'),
    import('$lib/server/memory/assigned-tasks/service'),
    import('$lib/server/memory/assigned-tasks/live'),
    // AI co-workers are an official module: their rows come through their `coworkers.notices` port.
    import('$lib/server/overview/coworker-notices'),
  ])
  const [{ needsYouReminders }, { reminderDeps }] = await Promise.all([
    import('$lib/server/memory/reminders/service'),
    import('$lib/server/memory/reminders/live'),
  ])
  // Messages is an official module: its mentions come through its `messages.chat` port, looked up now.
  const { getPort } = await import('$lib/module-host/ports')
  const chat = await getPort<MessagesChat>('messages.chat')
  const { getDoneKeys } = await import('$lib/server/dashboard/port')
  const [reminders, questions, tasks, notices, mentions, done] = await Promise.all([
    needsYouReminders(await reminderDeps(), userId),
    listQuestions(await teamQuestionDeps(), userId, { forMe: true }),
    needsYouTasks(await assignedTaskDeps(), userId),
    coworkerNoticesFor(userId),
    chat.mentionsOf(userId),
    getDoneKeys(userId),
  ])
  // A new platform release for the people who may install it (wish 9641ea7f).
  const { releaseInboxSource, upgradeInboxSource } = await import('$lib/server/updates/live')
  // The person's daily recap (wish b91e73fa): the recap is an official module, its item comes through its `recap.inbox` port.
  const { recapInboxFor } = await import('./recap-source')
  // Calendar invitations received by mail, through Calendar's `calendar.invites` port.
  const { calendarInvitesFor } = await import('./calendar-source')
  // A hung slot ee's watchdog restarted, for the owner (incident 2026-12-03, step 10).
  const { serverAlertInboxSource } = await import('$lib/server/substrate/watchdog-notice-live')
  // A critical security finding, for the owner and admins (Settings → Security).
  const { securityInboxSource } = await import('$lib/server/security/live')
  // New unread mail in the Inbox of the person's mailboxes (wish 30d8194f); Email is a core module.
  const { newMailBellItems } = await import('$lib/core-modules/email/inbox/new-mail-notice-live')
  // Notices official modules put into the person's inbox (notificationsOf(ctx).notify, wish 82d4a652).
  const { liveModuleNoticeItems } = await import('./module-notices-live')
  return [
    ...inboxItemsFrom({ reminders, questions: questions.questions, tasks, notices, mentions, done: new Set(done) }),
    ...(await releaseInboxSource(userId)),
    // The server was just upgraded, with what changed, for everyone (owner 2026-12-17).
    ...(await upgradeInboxSource()),
    ...(await recapInboxFor(userId)),
    ...(await calendarInvitesFor(userId)),
    ...(await serverAlertInboxSource(userId)),
    ...(await securityInboxSource(userId)),
    ...(await newMailBellItems(userId)),
    ...(await liveModuleNoticeItems(userId)),
  ]
}

export async function liveInboxDeps(): Promise<InboxDeps> {
  const { dbNotificationReads } = await import('./reads-db-store')
  return { sources: liveInboxSources, reads: await dbNotificationReads() }
}
