import { error, redirect } from '@sveltejs/kit'
import { pageHost } from 'eigen-sdk/official'

/**
 * Who may open Brand's owner/admin pages and endpoints (the core's requireAdmin and isUserAdmin, through
 * the SDK's page host: the member a signed-in user is, with their company role). Signed out → /login;
 * signed in but not owner or admin → 403. Nothing else is decided here; the tools check again.
 */
export async function requireAdmin<U extends { id: string }>(user: U | null | undefined): Promise<U> {
  if (!user) redirect(302, '/login')
  if (!(await isAdmin(user.id))) error(403, 'Forbidden')
  return user
}

/** Owner or admin of this company (false for anyone who is not a member). */
export async function isAdmin(userId: string): Promise<boolean> {
  return (await pageHost().member(userId))?.admin === true
}

/** The company role of a signed-in user; null when they are not a member. */
export async function roleOf(userId: string): Promise<'owner' | 'admin' | 'member' | null> {
  return (await pageHost().member(userId))?.role ?? null
}
