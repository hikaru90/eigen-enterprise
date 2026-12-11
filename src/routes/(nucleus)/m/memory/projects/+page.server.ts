import type { MyWorkResult } from '../../../../../lib/core-modules/memory/my-work-tools'
import type { Actions, PageServerLoad } from './$types'
import { randomUUID } from 'node:crypto'
import { error, fail, redirect } from '@sveltejs/kit'
import { KernelError } from '$lib/kernel/errors'
import { getUserRole, kernelRolesFor } from '$lib/server/auth/user-role'
import { appKernel } from '$lib/server/boot'
import { errorReport } from '$lib/server/errors/report'
import { assignedTaskDeps } from '$lib/server/memory/assigned-tasks/live'
import {
  AssignedTaskError,
  commentOnTask,
  completeTask,
  listTasks,
  markTaskSeen,
} from '$lib/server/memory/assigned-tasks/service'
import type { CompanyProjects } from '$lib/server/memory/company-projects'
import type { TeamOverview } from '$lib/server/memory/team-overview'
import { loadTimelinePageData } from '../../../../timeline/timeline-page-load'

/**
 * Projects (plan/phase-projects-gtd.md, "The page"): the team at a glance (memory.team_overview),
 * every project I may see in GTD groups (memory.company_projects, `?who=` filters it), then my
 * todos — what the Tasks tab showed (memory.my_work, the tasks assigned between members, my own
 * tasks from the timeline). Every read runs through the registry as me — the same reads the CLI
 * and the agent get.
 */
export const load: PageServerLoad = async (event) => {
  // Layout loads finish inside the request before this load may redirect (round 6 X3b).
  await event.parent()
  const timeline = await loadTimelinePageData(event)
  const userId = timeline.user.id
  const who = event.url.searchParams.get('who') || undefined
  const [assigned, myWork, team, projects] = await Promise.all([
    listTasks(await assignedTaskDeps(), userId),
    runAs<MyWorkResult>(userId, 'memory.my_work', {}),
    runAs<TeamOverview>(userId, 'memory.team_overview', {}),
    runAs<CompanyProjects>(userId, 'memory.company_projects', who === undefined ? {} : { who }),
  ])
  return { ...timeline, assigned, myWork, team, projects: projects.projects, who: who ?? null }
}

async function runAs<T>(userId: string, name: string, input: Record<string, unknown>): Promise<T> {
  const role = await getUserRole(userId)
  if (!role) throw error(403, 'Only a member of this company has tasks here.')
  const kernel = await appKernel()
  return (await kernel.registry.execute(name, input, {
    principal: { id: userId, kind: 'human', roles: kernelRolesFor(role) },
    requestId: randomUUID(),
  })) as T
}

function signedIn(locals: App.Locals): string {
  if (!locals.user) throw redirect(302, '/login')
  return locals.user.id
}

function taskId(form: FormData): string {
  const id = form.get('task_id')
  if (typeof id !== 'string' || !id) throw error(400, 'task_id is required')
  return id
}

/** The service's refusals come back to the form as messages; anything else is a real failure. */
async function run(id: string, attempted: string, fn: () => Promise<unknown>) {
  try {
    await fn()
    return { taskId: id, ok: true as const }
  } catch (err) {
    if (err instanceof AssignedTaskError) {
      return fail(err.code === 'not_found' ? 404 : err.code === 'forbidden' ? 403 : 400, {
        taskId: id,
        ...errorReport(err, {
          attempted,
          input: { task_id: id },
          plain: (e) => (e instanceof Error ? e.message : String(e)),
        }),
      })
    }
    throw err
  }
}

export const actions: Actions = {
  complete: async ({ locals, request }) => {
    const userId = signedIn(locals)
    const id = taskId(await request.formData())
    return run(id, 'Completing an assigned task on /m/memory/projects', async () =>
      completeTask(await assignedTaskDeps(), { userId, via: 'person' }, id),
    )
  },
  comment: async ({ locals, request }) => {
    const userId = signedIn(locals)
    const form = await request.formData()
    const id = taskId(form)
    const body = form.get('body')
    return run(id, 'Commenting on an assigned task on /m/memory/projects', async () =>
      commentOnTask(
        await assignedTaskDeps(),
        { userId, via: 'person' },
        id,
        typeof body === 'string' ? body : '',
      ),
    )
  },
  seen: async ({ locals, request }) => {
    const userId = signedIn(locals)
    const id = taskId(await request.formData())
    return run(id, 'Marking an assigned task as seen on /m/memory/projects', async () =>
      markTaskSeen(await assignedTaskDeps(), userId, id),
    )
  },
  /** The kanban's drop: memory.set_project_status as me (only my own projects move). */
  status: async ({ locals, request }) => {
    const userId = signedIn(locals)
    const form = await request.formData()
    const project = form.get('project_entity_id')
    const status = form.get('status')
    if (typeof project !== 'string' || !project) throw error(400, 'project_entity_id is required')
    try {
      await runAs(userId, 'memory.set_project_status', { project_entity_id: project, status })
      return { projectId: project, ok: true as const }
    } catch (err) {
      if (err instanceof KernelError) {
        return fail(err.code === 'permission_denied' ? 403 : 400, {
          projectId: project,
          ...errorReport(err, {
            attempted: 'Moving a project on the Projects board',
            input: { project_entity_id: project, status },
            plain: (e) => (e instanceof Error ? e.message : String(e)),
          }),
        })
      }
      throw err
    }
  },
}
