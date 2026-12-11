import type { RequestHandler } from './$types'
import { json } from '@sveltejs/kit'
import { emailPlatform } from '../../../../../lib/core-modules/email/platform/service'

/**
 * POST /api/mail/unsubscribe/<token> — RFC 8058 one-click unsubscribe, the
 * target of the List-Unsubscribe header. Mailbox providers POST
 * "List-Unsubscribe=One-Click" without an Origin (exempt from the cross-site
 * form check, $lib/server/csrf); the token is the authorisation and this can
 * only unsubscribe.
 */
export const POST: RequestHandler = async ({ params, url }) => {
  const platform = emailPlatform()
  const c = await platform.audience.unsubscribe(params.token)
  if (!c) return json({ error: 'unknown token' }, { status: 404 })
  // A campaign's mail names its campaign (?campaign=<id>): the unsubscribe counts for it.
  const campaign = url.searchParams.get('campaign')
  if (campaign) await platform.campaigns.recordUnsubscribe(campaign, params.token)
  return json({ ok: true, unsubscribed: true })
}
