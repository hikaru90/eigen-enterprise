import { kernelRolesFor, type MemberRole } from '$lib/server/auth/roles'
import { EeClient } from '$lib/server/ee/client'
import { assertOverseer, coworkerCard } from './access'

/**
 * The live view's plumbing (its picture and the person's input; everything else is a browser.* tool):
 * each request checks who asks, then passes to ee, which knows who has control. Nothing of it is
 * logged or stored: a password may be in the input, and in the picture while a person has control.
 */
export type LiveViewDeps = {
  ee: () => Pick<EeClient, 'browserOp'>
  role: (userId: string) => Promise<MemberRole | null>
  card: typeof coworkerCard
}

export const liveViewDeps: LiveViewDeps = {
  ee: () => new EeClient(),
  role: async (userId) => (await import('$lib/server/auth/user-role')).getUserRole(userId),
  card: coworkerCard,
}

/** ee's client for this person and co-worker; throws permission_denied for anyone who may not. */
export async function liveView(deps: LiveViewDeps, userId: string, coworkerId: string): Promise<Pick<EeClient, 'browserOp'>> {
  const role = await deps.role(userId)
  await assertOverseer({ id: userId, roles: role ? kernelRolesFor(role) : [] }, coworkerId, deps.card)
  return deps.ee()
}
