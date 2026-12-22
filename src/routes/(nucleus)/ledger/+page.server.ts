import { redirect } from '@sveltejs/kit'
import { roleCan } from '$lib/server/auth/capabilities'
import { getUserRole } from '$lib/server/auth/user-role'
import type { PageServerLoad } from './$types'

/** The business ledger opens on the invoices for the owner and admins, on the archive for everyone else. */
export const load: PageServerLoad = async ({ locals }) => {
  if (!locals.user) throw redirect(302, '/login')
  throw redirect(302, roleCan(await getUserRole(locals.user.id), 'ledger.manage') ? '/ledger/invoices' : '/ledger/archive')
}
