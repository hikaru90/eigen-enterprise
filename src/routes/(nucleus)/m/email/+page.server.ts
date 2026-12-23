import type { PageServerLoad } from './$types'
import { redirect } from '@sveltejs/kit'
import { requireMember } from './access.server'
import { EMAIL_MODE_COOKIE, emailLanding } from './tabs'

/**
 * /m/email opens your inbox (Contribute eb674853, plan/email-inbox.md S6). The
 * query (mailbox, folder, mail) carries over; the company-wide pending + sent
 * view moved to Company mail (/m/email/company), since 2026-11-16 Transactional mail (/m/email/transactional).
 * Since wish round 12-10 it opens where you last were (mailbox or Email Studio): Studio only when you chose it and
 * may see Studio pages; a link carrying a mail query always opens the inbox.
 */
export const load: PageServerLoad = async ({ locals, url, parent, cookies }) => {
  // Layout loads finish inside the request before this load may redirect (round 6 X3b).
  await parent()
  const me = await requireMember(locals)
  if (url.search) redirect(303, `/m/email/inbox${url.search}`)
  redirect(303, emailLanding(me, cookies.get(EMAIL_MODE_COOKIE)))
}
