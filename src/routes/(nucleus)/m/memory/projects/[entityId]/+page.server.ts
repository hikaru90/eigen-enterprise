import type { PageServerLoad } from './$types'
import { error, redirect } from '@sveltejs/kit'
import { parseProjectTaskStatusFilter } from '$lib/memory/project-task-status-filter'
import { parseProjectViewMode } from '$lib/memory/project-view-mode'
import { assignedTaskDeps } from '$lib/server/memory/assigned-tasks/live'
import { projectAssignedTasks } from '$lib/server/memory/assigned-tasks/service'
import { getUserRole } from '$lib/server/auth/user-role'
import { resolveProjectAccess } from '$lib/server/memory/memory-visibility'
import { loadProjectDetail } from '$lib/server/memory/project-detail'
import { canTidyProject } from '$lib/server/memory/project-tidy-access'
import { getUserPreferredTimezone } from '$lib/server/memory/user-timezone'
import { listProjectDocuments } from '$lib/server/text-files/service'

/** Project entity ids are uuids; anything else cannot exist (and would 500 in the query). */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * One project: the person's own (editable, with its Private switch) or a
 * colleague's shared one (read-only, with its owner — plan/
 * shared-memory-voice-agent-tools.md §1). A private project of someone else
 * does not exist for the reader (404).
 */
export const load: PageServerLoad = async (event) => {
  // Layout loads finish inside the request before this load may redirect (round 6 X3b).
  await event.parent()
  if (!event.locals.user) {
    throw redirect(302, '/login')
  }

  const entityId = event.params.entityId?.trim()
  if (!entityId || !UUID_RE.test(entityId)) error(404, 'Project not found')

  // The Roadmap system project has its own board page (P-4), whoever opens it.
  const access = await resolveProjectAccess(event.locals.user.id, entityId)
  if (access?.systemKey === 'roadmap') redirect(307, '/m/memory/projects/roadmap')

  event.depends('timeline:temporal-events', 'timeline:thoughts', `project:${entityId}`)

  const detail = await loadProjectDetail(event.locals.user.id, entityId)
  if (!detail) error(404, 'Project not found')

  const view = parseProjectViewMode(event.url.searchParams.get('view'))
  const statusFilter = parseProjectTaskStatusFilter(event.url.searchParams.get('status'))
  const [preferredTimezone, documents, assignedTasks, actorRole] = await Promise.all([
    getUserPreferredTimezone(event.locals.user.id),
    // The project's documents are Drive files (wish f3fc516e): the ones linked to its thoughts.
    listProjectDocuments(event.locals.user.id, entityId),
    // Tasks assigned between members in this project (drizzle/0258), read-only with the assignee.
    projectAssignedTasks(await assignedTaskDeps(), event.locals.user.id, entityId),
    getUserRole(event.locals.user.id),
  ])

  return {
    user: event.locals.user,
    preferredTimezone,
    view,
    statusFilter,
    project: detail.project,
    items: detail.items,
    owner: detail.owner,
    editable: detail.editable,
    // Tidy up (the AI review): its owner, and owner/admins on a colleague's shared project (owner 2026-12-21).
    canTidy: canTidyProject({
      actorId: event.locals.user.id,
      actorRole,
      ownerId: detail.owner.id,
      visibility: detail.project.visibility,
    }),
    documents,
    assignedTasks,
  }
}
