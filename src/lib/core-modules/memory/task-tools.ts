import { fact } from '$lib/i18n/stored-fact'
import { z } from 'zod'
import { KernelError } from '$lib/kernel/errors'
import type { ToolContext, ToolDescriptor } from '$lib/kernel/types'
import type { AssignedTaskDeps, AssignedTaskView, TaskActor } from '$lib/server/memory/assigned-tasks/service'
import type { ApplauseDeps } from '$lib/server/tasks/closures'
import { liveMemoryWriterOf, requireWriter, type MemoryWriter } from './assistant-writes'
import { TASK_TOOL_NAMES } from './manifest'

/**
 * tasks.* kernel tools (namespace owned by the memory module): one member
 * assigns a task to another member — a company member (tasks.assignees /
 * members.list), never a contact — and both follow it: the assignee completes
 * or comments, the assigner is notified. Who acts is resolved like Memory
 * writes (assistant-writes.ts): a person acts as themself; the company
 * assistant acts for the person it is answering, or fails loud. Not
 * approval-gated: the person asked for it in their own chat, and it only
 * lands with a colleague inside the company (owner decision log, 0159).
 */

export { TASK_TOOL_NAMES }

export type TaskToolDeps = {
  deps?: () => Promise<AssignedTaskDeps>
  closureDeps?: () => Promise<ApplauseDeps>
  writerOf?: (ctx: ToolContext) => Promise<MemoryWriter | null>
}

const dayPattern = /^\d{4}-\d{2}-\d{2}$/
const emptyInput = z.object({}).strict()
const assignInput = z
  .object({
    assignee_id: z.string().min(1).describe('The member id (from tasks.assignees), never a contact.'),
    title: z.string().min(1).max(200),
    context: z.string().max(4000).optional().describe('What the assignee needs to know to do it.'),
    due_on: z.string().regex(dayPattern, 'YYYY-MM-DD').optional().describe('Due day as YYYY-MM-DD.'),
    project: z.string().min(1).optional().describe('The project it belongs to (entity id from memory.list_projects): one you can see, active or someday.'),
  })
  .strict()
const setProjectInput = z
  .object({
    task_id: z.string().min(1),
    project: z.string().min(1).nullable().describe('The project entity id (from memory.list_projects), or null to take the task out of its project.'),
  })
  .strict()
const taskInput = z.object({ task_id: z.string().min(1) }).strict()
const commentInput = z.object({ task_id: z.string().min(1), body: z.string().min(1).max(4000) }).strict()

async function liveDeps(): Promise<AssignedTaskDeps> {
  const { assignedTaskDeps } = await import('$lib/server/memory/assigned-tasks/live')
  return assignedTaskDeps()
}

const closuresInput = z
  .object({
    since: z.string().datetime({ offset: true }).optional().describe('Only closures at or after this ISO time.'),
    before: z.string().datetime({ offset: true }).optional().describe('Cursor: only closures before this ISO time (closedAt of the last row seen).'),
    limit: z.number().int().min(1).max(200).optional().describe('At most this many (default 50).'),
  })
  .strict()
const closureInput = z.object({ closure_id: z.string().uuid().describe('A closure id from tasks.closures.') }).strict()

async function liveClosureDeps(): Promise<ApplauseDeps> {
  const { appSql, createScopedDrizzle } = await import('$lib/server/db')
  const { liveTaskNotify } = await import('$lib/server/memory/assigned-tasks/live')
  const { memberUiLocale } = await import('$lib/server/members/language-db')
  const { dbMemberStore } = await import('$lib/server/members/db-store')
  return {
    db: createScopedDrizzle(appSql),
    notify: (userId, n) => liveTaskNotify(userId, { ...n, email: false }),
    localeOf: memberUiLocale,
    nameOf: async (id) => {
      const m = await dbMemberStore.getMember(id)
      if (!m) throw new KernelError('data_not_found', `No member ${id}.`)
      return m.name
    },
  }
}

const closures = () => import('$lib/server/tasks/closures')
async function closureCall<T>(run: () => Promise<T>): Promise<T> {
  const { ClosureError } = await closures()
  try {
    return await run()
  } catch (e) {
    if (e instanceof ClosureError) throw new KernelError(e.code === 'not_found' ? 'data_not_found' : 'permission_denied', e.message)
    throw e
  }
}

const service = () => import('$lib/server/memory/assigned-tasks/service')
const view = (out: unknown) => out as AssignedTaskView | undefined

export function createTaskTools(opts: TaskToolDeps = {}): ToolDescriptor[] {
  const deps = opts.deps ?? liveDeps
  const closureDeps = opts.closureDeps ?? liveClosureDeps
  const writerOf = opts.writerOf ?? liveMemoryWriterOf
  const actor = async (ctx: ToolContext): Promise<TaskActor> => {
    const w = requireWriter(await writerOf(ctx))
    return { userId: w.userId, via: w.kind === 'assistant' ? 'assistant' : 'person' }
  }
  // Every member's own tasks (CB3: the brain reaches them as the member).
  const base: Pick<ToolDescriptor, 'module' | 'permission'> = { module: 'memory', permission: { roles: ['admin', 'member', 'agent'] } }

  return [
    {
      ...base,
      name: 'tasks.assignees',
      summary: "List the company's members a task can be assigned to (id, name, email): members only, never contacts. While privacy mode is on, email is null and hidden people are left out.",
      auditClass: 'read',
      inputSchema: emptyInput,
      handler: async (ctx) => ({ members: await (await service()).listAssignees(await deps(), (await actor(ctx)).userId) }),
    },
    {
      ...base,
      name: 'tasks.assign',
      summary:
        "Assign a task to another member of the company (assignee_id from tasks.assignees): a title, optional context and due day (YYYY-MM-DD). It appears in their Needs you and task list, marked as assigned by the person you work for, who is notified when it is completed or commented on. For the person's own tasks use memory.create_task.",
      auditClass: 'mutate',
      activity: (input: z.infer<typeof assignInput>, output: unknown) => {
        const t = view(output)
        return t
          ? fact('activity_tasks_assign', { assigner: t.assigner.name, title: t.title, assignee: t.assignee.name })
          : fact('activity_tasks_assign_unknown', { title: input.title })
      },
      inputSchema: assignInput,
      handler: async (ctx, input) => {
        const i = assignInput.parse(input)
        return (await service()).assignTask(await deps(), await actor(ctx), {
          assigneeId: i.assignee_id,
          title: i.title,
          context: i.context,
          dueOn: i.due_on,
          projectId: i.project,
        })
      },
    },
    {
      ...base,
      name: 'tasks.set_project',
      summary: 'Put a task the person you work for assigned into a project, move it, or take it out (project: null). Assigner only; the project must be one they can see, active or someday.',
      auditClass: 'mutate',
      activity: (_input: z.infer<typeof setProjectInput>, output: unknown) => {
        const t = view(output)
        if (!t) return fact('activity_tasks_set_project_unknown')
        return t.project
          ? fact('activity_tasks_set_project', { assigner: t.assigner.name, title: t.title, project: t.project.label })
          : fact('activity_tasks_set_project_none', { assigner: t.assigner.name, title: t.title })
      },
      inputSchema: setProjectInput,
      handler: async (ctx, input) => {
        const i = setProjectInput.parse(input)
        return (await service()).setTaskProject(await deps(), await actor(ctx), i.task_id, i.project)
      },
    },
    {
      ...base,
      name: 'tasks.list',
      summary: 'List the tasks assigned to the person you work for (assignedToMe) and by them (assignedByMe), with status, due day, comments and what is new for them.',
      auditClass: 'read',
      inputSchema: emptyInput,
      handler: async (ctx) => (await service()).listTasks(await deps(), (await actor(ctx)).userId),
    },
    {
      ...base,
      name: 'tasks.complete',
      summary: 'Mark a task assigned to the person you work for as done; the assigner is notified.',
      auditClass: 'mutate',
      activity: (_input: z.infer<typeof taskInput>, output: unknown) => {
        const t = view(output)
        return t ? fact('activity_tasks_complete', { assignee: t.assignee.name, title: t.title }) : fact('activity_tasks_complete_unknown')
      },
      inputSchema: taskInput,
      handler: async (ctx, input) => (await service()).completeTask(await deps(), await actor(ctx), taskInput.parse(input).task_id),
    },
    {
      ...base,
      name: 'tasks.comment',
      summary: 'Comment on an assigned task (as its assigner or assignee); the other person is notified.',
      auditClass: 'mutate',
      // The comment itself stays out of the audit line.
      activity: (_input: z.infer<typeof commentInput>, output: unknown) => {
        const t = view(output)
        const author = t?.comments.at(-1)?.author.name
        return t && author ? fact('activity_tasks_comment', { author, title: t.title }) : fact('activity_tasks_comment_unknown')
      },
      inputSchema: commentInput,
      handler: async (ctx, input) => {
        const i = commentInput.parse(input)
        return (await service()).commentOnTask(await deps(), await actor(ctx), i.task_id, i.body)
      },
    },
    {
      ...base,
      name: 'tasks.closures',
      summary:
        "Recently closed tasks across the company, newest first: who closed it (person or AI co-worker), when, its project, the title only when the task is shared (else title null, shared false), the applause count and whether the person you work for applauded. Page with before = the last closedAt.",
      auditClass: 'read',
      inputSchema: closuresInput,
      handler: async (ctx, input) => {
        const i = closuresInput.parse(input)
        const { userId } = await actor(ctx)
        const { listClosures } = await closures()
        return {
          closures: await listClosures((await closureDeps()).db, userId, {
            since: i.since ? new Date(i.since) : undefined,
            before: i.before ? new Date(i.before) : undefined,
            limit: i.limit ?? 50,
          }),
        }
      },
    },
    {
      ...base,
      name: 'tasks.applaud',
      summary: "Applaud a colleague's closed task (closure_id from tasks.closures); they are notified. Not your own.",
      auditClass: 'mutate',
      activity: () => fact('activity_tasks_applaud'),
      inputSchema: closureInput,
      handler: async (ctx, input) => {
        const { closure_id } = closureInput.parse(input)
        const { userId } = await actor(ctx)
        const d = await closureDeps()
        return closureCall(async () => (await closures()).applaud(d, userId, closure_id))
      },
    },
    {
      ...base,
      name: 'tasks.unapplaud',
      summary: 'Take back your applause on a closed task (closure_id from tasks.closures).',
      auditClass: 'mutate',
      activity: () => fact('activity_tasks_unapplaud'),
      inputSchema: closureInput,
      handler: async (ctx, input) => {
        const { closure_id } = closureInput.parse(input)
        const { userId } = await actor(ctx)
        const d = await closureDeps()
        return closureCall(async () => (await closures()).unapplaud(d.db, userId, closure_id))
      },
    },
  ]
}
