import type { RequestHandler } from './$types'
import { json } from '@sveltejs/kit'
import { errorReport } from '$lib/server/errors/report'
import { sendCheck } from '../../../../../../../../lib/core-modules/email/platform/campaigns/send-check'
import { CampaignError } from '../../../../../../../../lib/core-modules/email/platform/campaigns/service'
import { emailPlatform } from '../../../../../../../../lib/core-modules/email/platform/service'
import { TemplateError } from '../../../../../../../../lib/core-modules/email/platform/templates/service'
import { requireMember } from '../../../../access.server'

/**
 * GET …/emails/<id>/send-check?list=<id>&list=<id>&from=<address>: what the saved email still needs and how many
 * people get it. The same as the read tool email.template_send_check.
 */
export const GET: RequestHandler = async ({ locals, params, url }) => {
  await requireMember(locals)
  try {
    return json(await sendCheck(emailPlatform(), { templateId: params.id, listIds: url.searchParams.getAll('list'), from: url.searchParams.get('from') }))
  } catch (err) {
    if (err instanceof TemplateError || err instanceof CampaignError)
      return json(errorReport(err, { attempted: 'Checking a marketing email before it is sent', plain: () => err.message }), { status: 422 })
    throw err
  }
}
