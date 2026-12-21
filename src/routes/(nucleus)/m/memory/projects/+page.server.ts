import type { Actions, PageServerLoad } from './$types'
import { randomUUID } from 'node:crypto'
import { error, fail, redirect } from '@sveltejs/kit'
import { KernelError } from '$lib/kernel/errors'
import { parseProjectsDateRange } from '$lib/memory/projects-date-range'
import { getUserRole, kernelRolesFor } from '$lib/server/auth/user-role'
import { appKernel } from '$lib/server/boot'
import { errorReport } from '$lib/server/errors/report'
import type { CompanyProjectsView } from '$lib/core-modules/memory/team-tools'
import type { TeamOverview } from '$lib/server/memory/team-overview'
import { getUserPreferredTimezone } from '$lib/server/memory/user-timezone'

/**
 * Projects (plan/phase-projects-gtd.md, "The page"; Projects · Tasks tabs since owner 2026-12-20):
 * the team chips and every project I may see, scoped by the top-right date range. The tasks
 * themselves live on the Tasks tab (/m/memory/tasks).
 */
export const load: PageServerLoad = async (event) => {
  // Layout loads finish inside the request before this load may redirect (round 6 X3b).
  await event.parent()
  if (!event.locals.user) throw redirect(302, '/login')
  const user = event.locals.user
  const dateRange = parseProjectsDateRange(event.url.searchParams)
  const who = event.url.searchParams.get('who') || undefined
  const rangeInput = { from: dateRange.from, to: dateRange.to }
  const [preferredTimezone, team, projects] = await Promise.all([
    getUserPreferredTimezone(user.id),
    runAs<TeamOverview>(user.id, 'memory.team_overview', rangeInput),
    runAs<CompanyProjectsView>(user.id, 'memory.company_projects', {
      ...(who === undefined ? {} : { who }),
      ...rangeInput,
    }),
  ])
  return {
    user,
    preferredTimezone,
    team,
    projects: projects.projects,
    boardOrder: projects.boardOrder,
    who: who ?? null,
    dateRange,
  }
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

export const actions: Actions = {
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
  /** A card dropped within its column: memory.set_projects_board_order as me (my own board only). */
  order: async ({ locals, request }) => {
    const userId = signedIn(locals)
    const form = await request.formData()
    const column = form.get('column')
    const ids = form.getAll('project_entity_id').filter((v): v is string => typeof v === 'string' && v !== '')
    try {
      await runAs(userId, 'memory.set_projects_board_order', { column, project_entity_ids: ids })
      return { ok: true as const }
    } catch (err) {
      if (err instanceof KernelError) {
        return fail(err.code === 'permission_denied' ? 403 : 400, {
          ...errorReport(err, {
            attempted: 'Arranging a column of the Projects board',
            input: { column, project_entity_ids: ids },
            plain: (e) => (e instanceof Error ? e.message : String(e)),
          }),
        })
      }
      throw err
    }
  },
}
