import type { Actions, PageServerLoad } from './$types'
import { error } from '@sveltejs/kit'
import { emailPlatform } from '../../../../lib/core-modules/email/platform/service'

/**
 * /mail/confirm/<token> — double opt-in. Opening the link only asks (mail
 * scanners open links); the button confirms, then the list's flows start.
 * The link works for 7 days after its mail went out (Owlery's expiry).
 */
export const load: PageServerLoad = async ({ params }) => {
  const a = emailPlatform().audience
  const c = await a.contactByToken(params.token)
  if (!c) error(404, 'This confirmation link is not valid (any more).')
  // A link older than 7 days (Owlery's expiry) confirms nothing; the list owner sends a fresh one.
  return { email: c.email, list: c.listName, status: c.status, expired: a.confirmationExpired(c) }
}

export const actions: Actions = {
  default: async ({ params }) => {
    const c = await emailPlatform().audience.confirm(params.token)
    if (!c) error(404, 'This confirmation link is not valid (any more).')
    return { status: c.status, expired: c.expired }
  },
}
