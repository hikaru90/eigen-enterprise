import type { Actions, PageServerLoad } from './$types'
import { error } from '@sveltejs/kit'
import { emailPlatform } from '../../../../lib/core-modules/email/platform/service'

/**
 * /mail/unsubscribe/<token> — the link in every list mail ({{ unsubscribe_url }}).
 * Public; the unguessable token identifies one contact on one list. Opening
 * the page changes nothing (link scanners open links); the button does.
 */
export const load: PageServerLoad = async ({ params }) => {
  const c = await emailPlatform().audience.contactByToken(params.token)
  if (!c) error(404, 'This unsubscribe link is not valid (any more).')
  return { email: c.email, list: c.listName, unsubscribed: c.status === 'unsubscribed' }
}

export const actions: Actions = {
  default: async ({ params, url }) => {
    const platform = emailPlatform()
    const c = await platform.audience.unsubscribe(params.token)
    if (!c) error(404, 'This unsubscribe link is not valid (any more).')
    // A campaign's link names its campaign (?campaign=<id>): the unsubscribe counts for it.
    const campaign = url.searchParams.get('campaign')
    if (campaign) await platform.campaigns.recordUnsubscribe(campaign, params.token)
    return { done: true }
  },
}
