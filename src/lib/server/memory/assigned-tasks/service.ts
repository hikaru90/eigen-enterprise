import { m } from '$lib/paraglide/messages.js'
import type { Locale } from '$lib/paraglide/runtime'
import { aFormerMember } from '$lib/members/former-member'
import type { Presented, PrivacyReader, PrivacyView } from '$lib/server/privacy/rule'
import type { AssignedTask, AssignedTaskComment, AssignedTaskStore, AssigneeUpdate, AssignerUpdate, TaskSide } from './store'

/**
 * Assigned tasks: one member gives another member a task (Contribute: "assign
 * a task to another organization member"). Memory is private per person, so
 * an assigned task is not a thought in anyone's Memory: it is a company-level
 * record (migration 0158) that exactly two people read — the assigner and the
 * assignee. The assignee sees its title, context and due date, never the
 * assigner's Memory. People come from the company's members (the directory),
 * never from contacts.
 *
 * The assignee finds it under Needs you (while open) and in Memory › Tasks;
 * the assigner finds it in Memory › Tasks as "assigned by you", and under
 * Needs you while the assignee's completion or comment is unseen. Each change
 * notifies the other person (push, and email for the assignment and the
 * completion); a failed notification is logged and never fails the change.
 */

/** `kind`: a person or an AI co-worker (plan/phase-ai-coworkers.md); the live directory always sets it. */
export type TaskPerson = { id: string; name: string; email: string; kind?: 'human' | 'coworker' }

export type TaskDirectory = {
  get(id: string): Promise<TaskPerson | null>
  list(): Promise<TaskPerson[]>
  /** A removed member's label ("Former member" (no name kept: GDPR, wish f3bd0f54), Contribute 81f2b4a7); null = not one. Display only. */
  formerName(id: string): Promise<string | null>
  /**
   * Privacy mode for one viewer ($lib/server/privacy): every name shown to a person (views,
   * notifications, refusals) and the assignee list go through it. Validation reads real data.
   */
  privacy: PrivacyReader
}

/** A person to give a task to, as listed: the email is null while privacy mode is on. */
export type TaskAssignee = Presented<TaskPerson>

export type TaskNotification = {
  title: string
  body: string
  url: string
  tag: string
  /** Mirror the push to the person's email (only for the assignment and the completion). */
  email: boolean
}

/**
 * A task given to an AI co-worker asks it for a turn (plan/phase-ai-coworkers.md
 * C6): when it is assigned, and when a person comments on it while it is open.
 * The co-worker works it and answers with a comment (and completes it when
 * done). Co-workers get no push: this replaces the assignee's notification.
 */
export type CoworkerTaskEvent =
  | { kind: 'assigned'; taskId: string; coworkerId: string; byUserId: string; at: Date; delegationChain: string[] }
  | { kind: 'commented'; taskId: string; coworkerId: string; byUserId: string; commentId: string; at: Date }

/** A project as one viewer may see it (plan/phase-projects-gtd.md): theirs, or a colleague's company-visible one. */
export type TaskProject = {
  id: string
  label: string
  ownerId: string
  visibility: 'company' | 'private'
  status: 'active' | 'someday' | 'completed' | 'dismissed'
}

/** One of the project owner's own tasks in a project (a task thought): its responsible person is its author. */
export type ProjectOwnTask = { authorId: string; status: 'open' | 'done'; completedAt: Date | null }

export type TaskProjects = {
  /** The project if the viewer may see it (row-level security in the viewer's scope), or null. */
  get(viewerId: string, entityId: string): Promise<TaskProject | null>
  /** Every live (active or someday) project the viewer may see, with its owner's own tasks in it. */
  visible(viewerId: string): Promise<Array<TaskProject & { ownTasks: ProjectOwnTask[] }>>
}

export type AssignedTaskDeps = {
  store: AssignedTaskStore
  directory: TaskDirectory
  /** Projects an assigned task can belong to (live: canonical_entity in the viewer's RLS scope). */
  projects: TaskProjects
  notify: (userId: string, n: TaskNotification) => Promise<void>
  /** The recipient's UI language for the notification's words (live: their own, else the company's); absent = the ambient locale. */
  localeOf?: (userId: string) => Promise<Locale>
  /** Queues the co-worker's turn on a task given to it (live: the co-workers' port coworkers.tasks). */
  coworkerWork: (e: CoworkerTaskEvent) => Promise<void>
  /**
   * The delegation chain a task for an AI co-worker carries, checked BEFORE the
   * task exists: [] when a person assigns; refused (AssignedTaskError 'forbidden')
   * when a co-worker's hand-off would pass the chain limit or loop
   * (live: the co-workers' port coworkers.tasks, rule in modules/coworkers/server/delegation.ts).
   */
  coworkerDelegation: (assigner: { id: string; kind: 'human' | 'coworker' }, assigneeId: string) => Promise<string[]>
  now?: () => Date
  newId?: () => string
}

/** Who acts: the person themself, or their assistant on their word in chat. */
export type TaskActor = { userId: string; via: 'person' | 'assistant' }

export type AssignedTaskView = {
  id: string
  title: string
  context: string
  dueOn: string | null
  status: 'open' | 'done'
  createdVia: 'person' | 'assistant'
  createdAt: string
  completedAt: string | null
  assigner: { id: string; name: string }
  assignee: { id: string; name: string }
  /** The project it belongs to, when the viewer may see that project; null = none (or not visible to them). */
  project: { id: string; label: string } | null
  /** The viewer's side of the task. */
  role: TaskSide
  /** What happened for the viewer that they have not acknowledged yet; null = nothing new. */
  update: { kind: AssigneeUpdate | AssignerUpdate; at: string } | null
  comments: Array<{ id: string; author: { id: string; name: string }; body: string; at: string }>
}

export type TaskLists = { assignedToMe: AssignedTaskView[]; assignedByMe: AssignedTaskView[] }
/** Needs you: the open tasks given to me, and what happened on the tasks I gave out. */
export type NeedsYouTasks = { assignedToMe: AssignedTaskView[]; updates: AssignedTaskView[] }

export class AssignedTaskError extends Error {
  constructor(
    readonly code: 'invalid' | 'not_found' | 'forbidden' | 'conflict',
    message: string,
  ) {
    super(message)
    this.name = 'AssignedTaskError'
  }
}

export const TASKS_URL = '/m/memory/tasks'
export const FORMER_MEMBER = 'A former member'
const TITLE_MAX = 200
const CONTEXT_MAX = 4000
const COMMENT_MAX = 4000

const nowOf = (d: AssignedTaskDeps) => (d.now ? d.now() : new Date())
const newIdOf = (d: AssignedTaskDeps) => (d.newId ? d.newId() : crypto.randomUUID())

function snippet(text: string, max = 140): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`
}

function validDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const d = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value
}

async function requireMember(d: AssignedTaskDeps, id: string, who: string): Promise<TaskPerson> {
  const person = await d.directory.get(id)
  if (!person) throw new AssignedTaskError('invalid', `${who} is not a member of this company. Pick a member (tasks.assignees), not a contact.`)
  return person
}

/** A task the person may see: theirs as assigner or assignee; anyone else gets "not found". */
async function visibleTask(d: AssignedTaskDeps, userId: string, taskId: string): Promise<{ task: AssignedTask; side: TaskSide }> {
  const task = await d.store.get(taskId)
  if (task && task.assigneeId === userId) return { task, side: 'assignee' }
  if (task && task.assignerId === userId) return { task, side: 'assigner' }
  throw new AssignedTaskError('not_found', 'Assigned task not found.')
}

async function send(d: AssignedTaskDeps, userId: string, n: TaskNotification): Promise<void> {
  try {
    await d.notify(userId, n)
  } catch (err) {
    console.error('[assigned-tasks] notification failed', { userId, tag: n.tag, error: err instanceof Error ? err.message : String(err) })
  }
}

function unseen(updateAt: Date | null, seenAt: Date | null): boolean {
  // A tie counts as unseen: an update in the same millisecond as the last look (e.g. assigned and done at once) must not vanish.
  return updateAt !== null && (seenAt === null || seenAt.getTime() <= updateAt.getTime())
}

async function views(d: AssignedTaskDeps, viewerId: string, tasks: AssignedTask[]): Promise<AssignedTaskView[]> {
  if (tasks.length === 0) return []
  const comments = await d.store.comments(tasks.map((t) => t.id))
  const ids = new Set<string>()
  for (const t of tasks) ids.add(t.assignerId).add(t.assigneeId)
  for (const c of comments) ids.add(c.authorId)
  const names = new Map<string, string>()
  const privacy = await d.directory.privacy(viewerId)
  for (const id of ids) names.set(id, await nameIn(d, privacy, id))
  const person = (id: string) => ({ id, name: names.get(id) ?? aFormerMember() })
  const projects = new Map<string, { id: string; label: string } | null>()
  for (const t of tasks) {
    if (t.projectEntityId && !projects.has(t.projectEntityId)) {
      const p = await d.projects.get(viewerId, t.projectEntityId)
      projects.set(t.projectEntityId, p ? { id: p.id, label: p.label } : null)
    }
  }
  const byTask = new Map<string, AssignedTaskComment[]>()
  for (const c of comments) byTask.set(c.taskId, [...(byTask.get(c.taskId) ?? []), c])
  return tasks.map((t) => {
    const role: TaskSide = t.assigneeId === viewerId ? 'assignee' : 'assigner'
    const update =
      role === 'assignee'
        ? unseen(t.assigneeUpdateAt, t.assigneeSeenAt) && t.assigneeUpdate
          ? { kind: t.assigneeUpdate, at: t.assigneeUpdateAt!.toISOString() }
          : null
        : unseen(t.assignerUpdateAt, t.assignerSeenAt) && t.assignerUpdate
          ? { kind: t.assignerUpdate, at: t.assignerUpdateAt!.toISOString() }
          : null
    return {
      id: t.id,
      title: t.title,
      context: t.context,
      dueOn: t.dueOn,
      status: t.status,
      createdVia: t.createdVia,
      createdAt: t.createdAt.toISOString(),
      completedAt: t.completedAt?.toISOString() ?? null,
      assigner: person(t.assignerId),
      assignee: person(t.assigneeId),
      project: t.projectEntityId ? (projects.get(t.projectEntityId) ?? null) : null,
      role,
      update,
      comments: (byTask.get(t.id) ?? []).map((c) => ({ id: c.id, author: person(c.authorId), body: c.body, at: c.createdAt.toISOString() })),
    }
  })
}

async function viewOne(d: AssignedTaskDeps, viewerId: string, task: AssignedTask): Promise<AssignedTaskView> {
  return (await views(d, viewerId, [task]))[0]
}

/**
 * The members a person can give a task to: everyone in the company but themself. Privacy mode on:
 * hidden people are left out and no email is shown (null).
 */
export async function listAssignees(d: AssignedTaskDeps, userId: string): Promise<TaskAssignee[]> {
  const privacy = await d.directory.privacy(userId)
  return privacy.presentPeople(
    (await d.directory.list())
      .filter((p) => p.id !== userId)
      .map((p) => ({ id: p.id, name: p.name, email: p.email, ...(p.kind ? { kind: p.kind } : {}) })),
  )
}

/**
 * The project a task may be put in by this person: one they may see (theirs, or
 * company-visible) and still live (active or someday). Anything else fails loud.
 */
async function requireLiveProject(d: AssignedTaskDeps, viewerId: string, entityId: string): Promise<TaskProject> {
  const project = await d.projects.get(viewerId, entityId)
  if (!project || (project.ownerId !== viewerId && project.visibility !== 'company')) {
    throw new AssignedTaskError('not_found', `Project "${entityId}" not found (memory.list_projects lists the projects you can see).`)
  }
  if (project.status !== 'active' && project.status !== 'someday') {
    throw new AssignedTaskError('invalid', `'${project.label}' is ${project.status}: a task can only go into an active or someday project.`)
  }
  return project
}

export async function assignTask(
  d: AssignedTaskDeps,
  actor: TaskActor,
  input: { assigneeId: string; title: string; context?: string; dueOn?: string | null; projectId?: string | null },
): Promise<AssignedTaskView> {
  const title = input.title.trim()
  if (!title || title.length > TITLE_MAX) throw new AssignedTaskError('invalid', `A task needs a title of 1 to ${TITLE_MAX} characters.`)
  const context = (input.context ?? '').trim()
  if (context.length > CONTEXT_MAX) throw new AssignedTaskError('invalid', `The context is longer than ${CONTEXT_MAX} characters.`)
  const dueOn = input.dueOn?.trim() || null
  if (dueOn !== null && !validDay(dueOn)) throw new AssignedTaskError('invalid', `The due date must be a calendar day as YYYY-MM-DD (got "${dueOn}").`)
  const assigner = await requireMember(d, actor.userId, 'The assigner')
  if (input.assigneeId === actor.userId) {
    throw new AssignedTaskError('invalid', 'That is your own task: capture it in your Memory instead (memory.capture_thought). Assigning is for another member.')
  }
  const assignee = await requireMember(d, input.assigneeId, `"${input.assigneeId}"`)
  const projectId = input.projectId?.trim() || null
  if (projectId !== null) await requireLiveProject(d, assigner.id, projectId)
  // A co-worker → co-worker hand-off is checked before anything is written (no task when refused).
  const delegationChain = assignee.kind === 'coworker' ? await d.coworkerDelegation({ id: assigner.id, kind: assigner.kind === 'coworker' ? 'coworker' : 'human' }, assignee.id) : []
  const at = nowOf(d)
  const task: AssignedTask = {
    id: newIdOf(d),
    assignerId: assigner.id,
    assigneeId: assignee.id,
    title,
    context,
    dueOn,
    status: 'open',
    createdVia: actor.via,
    createdAt: at,
    updatedAt: at,
    completedAt: null,
    assigneeUpdate: 'assigned',
    assigneeUpdateAt: at,
    assigneeSeenAt: null,
    assignerUpdate: null,
    assignerUpdateAt: null,
    assignerSeenAt: at,
    projectEntityId: projectId,
    overdueAnnouncedFor: null,
  }
  await d.store.insert(task)
  if (assignee.kind === 'coworker') {
    // An AI co-worker works it: its turn is queued (a failure to queue fails loud; the task stays assigned).
    await d.coworkerWork({ kind: 'assigned', taskId: task.id, coworkerId: assignee.id, byUserId: assigner.id, at, delegationChain })
  } else {
    const o = { locale: await d.localeOf?.(assignee.id) }
    await send(d, assignee.id, {
      title: m.task_notify_assigned({ name: await nameOf(d, assignee.id, assigner.id) }, o),
      body: snippet(dueOn ? m.task_notify_assigned_due({ title, due: dueOn }, o) : title),
      url: TASKS_URL,
      tag: `assigned-task-${task.id}`,
      email: true,
    })
  }
  return viewOne(d, actor.userId, task)
}

export async function listTasks(d: AssignedTaskDeps, userId: string): Promise<TaskLists> {
  const all = await views(d, userId, await d.store.listFor(userId))
  return {
    assignedToMe: all.filter((t) => t.role === 'assignee'),
    assignedByMe: all.filter((t) => t.role === 'assigner'),
  }
}

export async function needsYouTasks(d: AssignedTaskDeps, userId: string): Promise<NeedsYouTasks> {
  const { assignedToMe, assignedByMe } = await listTasks(d, userId)
  return {
    assignedToMe: assignedToMe.filter((t) => t.status === 'open'),
    updates: assignedByMe.filter((t) => t.update !== null),
  }
}

export async function completeTask(d: AssignedTaskDeps, actor: TaskActor, taskId: string): Promise<AssignedTaskView> {
  const { task, side } = await visibleTask(d, actor.userId, taskId)
  if (side !== 'assignee') {
    const name = await nameOf(d, actor.userId, task.assigneeId)
    throw new AssignedTaskError('forbidden', `Only ${name} can mark this task done: it is assigned to them.`)
  }
  const done = await d.store.complete(task.id, nowOf(d))
  if (!done) throw new AssignedTaskError('conflict', `'${task.title}' is already done.`)
  const assignee = await nameOf(d, task.assignerId, task.assigneeId)
  await send(d, task.assignerId, {
    title: m.task_notify_completed({ name: assignee, title: snippet(task.title, 80) }, { locale: await d.localeOf?.(task.assignerId) }),
    body: snippet(task.title),
    url: TASKS_URL,
    tag: `assigned-task-${task.id}`,
    email: true,
  })
  return viewOne(d, actor.userId, done)
}

export async function commentOnTask(d: AssignedTaskDeps, actor: TaskActor, taskId: string, body: string): Promise<AssignedTaskView> {
  const { task, side } = await visibleTask(d, actor.userId, taskId)
  const text = body.trim()
  if (!text || text.length > COMMENT_MAX) throw new AssignedTaskError('invalid', `A comment needs 1 to ${COMMENT_MAX} characters.`)
  const comment = { id: newIdOf(d), taskId: task.id, authorId: actor.userId, body: text, createdAt: nowOf(d) }
  const updated = await d.store.addComment(comment, side)
  const authorPerson = await d.directory.get(actor.userId)
  const assignee = side === 'assigner' ? await d.directory.get(task.assigneeId) : null
  if (assignee?.kind === 'coworker') {
    // A person's comment on an open task an AI co-worker works asks it for one more turn; a co-worker's comment does not.
    if (authorPerson?.kind === 'human' && task.status === 'open') {
      await d.coworkerWork({ kind: 'commented', taskId: task.id, coworkerId: assignee.id, byUserId: actor.userId, commentId: comment.id, at: comment.createdAt })
    }
  } else {
    const recipient = side === 'assignee' ? task.assignerId : task.assigneeId
    const locale = await d.localeOf?.(recipient)
    const author = authorPerson ? await nameOf(d, recipient, actor.userId) : aFormerMember(locale)
    await send(d, recipient, {
      title: m.task_notify_commented({ name: author, title: snippet(task.title, 80) }, { locale }),
      body: snippet(text),
      url: TASKS_URL,
      tag: `assigned-task-${task.id}`,
      email: false,
    })
  }
  return viewOne(d, actor.userId, updated)
}

/** One task as its assigner or assignee sees it (an AI co-worker's turn reads its task this way). */
export async function getTask(d: AssignedTaskDeps, userId: string, taskId: string): Promise<AssignedTaskView> {
  const { task } = await visibleTask(d, userId, taskId)
  return viewOne(d, userId, task)
}

/** The person acknowledged what happened on the task (the "Got it" on Needs you). */
export async function markTaskSeen(d: AssignedTaskDeps, userId: string, taskId: string): Promise<void> {
  const { task, side } = await visibleTask(d, userId, taskId)
  await d.store.markSeen(task.id, side, nowOf(d))
}

/** The assigner puts their task into a project, moves it, or takes it out (null). */
export async function setTaskProject(d: AssignedTaskDeps, actor: TaskActor, taskId: string, projectId: string | null): Promise<AssignedTaskView> {
  const { task, side } = await visibleTask(d, actor.userId, taskId)
  if (side !== 'assigner') throw new AssignedTaskError('forbidden', 'Only the person who assigned this task can change its project.')
  const id = projectId?.trim() || null
  if (id !== null) await requireLiveProject(d, actor.userId, id)
  const updated = await d.store.setProject(task.id, id, nowOf(d))
  if (!updated) throw new AssignedTaskError('not_found', 'Assigned task not found.')
  return viewOne(d, actor.userId, updated)
}

/** A task of a project as anyone who may see the project reads it: no comments, no context (those stay between the two people). */
export type ProjectAssignedTask = {
  id: string
  title: string
  dueOn: string | null
  status: 'open' | 'done'
  completedAt: string | null
  assignee: { id: string; name: string }
  assigner: { id: string; name: string }
}

/** How a person reads to this viewer: their name (privacy mode: "Hidden person" for a hidden one), a removed member's label. */
async function nameOf(d: AssignedTaskDeps, viewerId: string, id: string): Promise<string> {
  return nameIn(d, await d.directory.privacy(viewerId), id)
}

/** nameOf with the viewer's privacy rule already read (one read for a whole list). */
async function nameIn(d: AssignedTaskDeps, privacy: PrivacyView, id: string): Promise<string> {
  const person = await d.directory.get(id)
  if (!person) return (await d.directory.formerName(id)) ?? aFormerMember()
  return privacy.on ? privacy.displayName({ id, name: person.name }) : person.name
}

/** The tasks assigned in one project, for a viewer who may see it (else not found). */
export async function projectAssignedTasks(d: AssignedTaskDeps, viewerId: string, projectId: string): Promise<ProjectAssignedTask[]> {
  const project = await d.projects.get(viewerId, projectId)
  if (!project || (project.ownerId !== viewerId && project.visibility !== 'company')) {
    throw new AssignedTaskError('not_found', `Project "${projectId}" not found.`)
  }
  const tasks = await d.store.listByProjects([project.id])
  const names = new Map<string, string>()
  const privacy = await d.directory.privacy(viewerId)
  for (const t of tasks) for (const id of [t.assigneeId, t.assignerId]) if (!names.has(id)) names.set(id, await nameIn(d, privacy, id))
  return tasks.map((t) => ({
    id: t.id,
    title: t.title,
    dueOn: t.dueOn,
    status: t.status,
    completedAt: t.completedAt?.toISOString() ?? null,
    assignee: { id: t.assigneeId, name: names.get(t.assigneeId)! },
    assigner: { id: t.assignerId, name: names.get(t.assignerId)! },
  }))
}

export type ProjectPerson = { id: string; name: string; owner: boolean; open: number; doneLast7Days: number }
export type ProjectPeople = { projectId: string; label: string; people: ProjectPerson[] }

const WEEK_MS = 7 * 24 * 60 * 60 * 1000

/**
 * Who is on each project the viewer may see (owner decision 4: one responsible
 * person per task; who is on a project = who is responsible for its tasks): the
 * owner, every author of the owner's own tasks in it, and every assignee of a
 * task assigned in it — each with their open tasks and the ones done in the last
 * 7 days. Only projects the viewer may see; observation only (counts, no judgment).
 */
export async function projectPeople(d: AssignedTaskDeps, viewerId: string): Promise<ProjectPeople[]> {
  const projects = (await d.projects.visible(viewerId)).filter((p) => p.ownerId === viewerId || p.visibility === 'company')
  if (projects.length === 0) return []
  const assigned = await d.store.listByProjects(projects.map((p) => p.id))
  const since = nowOf(d).getTime() - WEEK_MS
  const names = new Map<string, string>()
  const privacy = await d.directory.privacy(viewerId)
  const out: ProjectPeople[] = []
  for (const p of projects) {
    const people = new Map<string, { open: number; done: number }>([[p.ownerId, { open: 0, done: 0 }]])
    const count = (id: string, status: 'open' | 'done', completedAt: Date | null) => {
      const c = people.get(id) ?? { open: 0, done: 0 }
      if (status === 'open') c.open++
      else if (completedAt && completedAt.getTime() >= since) c.done++
      people.set(id, c)
    }
    for (const t of p.ownTasks) count(t.authorId, t.status, t.completedAt)
    for (const t of assigned) if (t.projectEntityId === p.id) count(t.assigneeId, t.status, t.completedAt)
    const list: ProjectPerson[] = []
    for (const [id, c] of people) {
      if (!names.has(id)) names.set(id, await nameIn(d, privacy, id))
      list.push({ id, name: names.get(id)!, owner: id === p.ownerId, open: c.open, doneLast7Days: c.done })
    }
    list.sort((a, b) => Number(b.owner) - Number(a.owner) || a.name.localeCompare(b.name))
    out.push({ projectId: p.id, label: p.label, people: list })
  }
  return out
}
