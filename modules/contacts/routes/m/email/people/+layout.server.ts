import { redirect } from '@sveltejs/kit'
import type { LayoutServerLoad } from 'eigen-sdk/official/ui/types'
import { contactsContext } from '../../../../context'
import { CONTACTS_MODULE_ID, contactsManifest } from '../../../../manifest'

/**
 * Contacts inside the Email area (plan/contribute-round-3.md W1; moved from /m/contacts 2026-11-13). A system module: its
 * status comes from the same activation the kernel gates its tools on (the module's context, bound by the host).
 */
export const load: LayoutServerLoad = async (event) => {
  // Layout loads finish inside the request before this load may redirect (round 6 X3b).
  await event.parent()
  if (!event.locals.user) throw redirect(302, '/login')
  const active = (await contactsContext().activations.get(CONTACTS_MODULE_ID)) === true
  return { contactsModule: { name: contactsManifest.name, active } }
}
