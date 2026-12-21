import { isAdminRole, type MemberRole } from '$lib/server/auth/roles'
import { getUserRole } from '$lib/server/auth/user-role'
import { withDbUser } from '$lib/server/db'
import { resolveProjectAccess } from '$lib/server/memory/memory-visibility'

export class ProjectTidyRefused extends Error {}

/**
 * Who may tidy up a project (its AI review and the review's apply — owner 2026-12-21:
 * "I should be able to tidy up projects from other people"): its owner, and the
 * company's owner and admins for a colleague's shared project. A private project of
 * someone else does not exist for anyone else (not found), like on its page.
 */
export function canTidyProject(input: {
  actorId: string
  actorRole: MemberRole | null
  ownerId: string
  visibility: string
}): boolean {
  if (input.ownerId === input.actorId) return true
  return input.visibility === 'company' && isAdminRole(input.actorRole)
}

/**
 * Run `fn` as the project's owner: their id, and for a colleague's project their
 * row-level-security session, so the tasks, order and deadlines change in the
 * owner's own project exactly as if they had tidied it themselves.
 */
export async function asProjectOwner<T>(
  actorId: string,
  projectEntityId: string,
  fn: (ownerId: string) => Promise<T>,
): Promise<T> {
  const access = await resolveProjectAccess(actorId, projectEntityId)
  if (!access || (access.ownerId !== actorId && access.visibility !== 'company')) {
    throw new Error('Project not found')
  }
  if (access.ownerId === actorId) return fn(actorId)
  const actorRole = await getUserRole(actorId)
  if (!canTidyProject({ actorId, actorRole, ownerId: access.ownerId, visibility: access.visibility })) {
    throw new ProjectTidyRefused(
      `Only ${access.ownerName} or an admin can tidy up this project.`,
    )
  }
  return withDbUser(access.ownerId, () => fn(access.ownerId))
}
