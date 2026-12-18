import type { Actions, PageServerLoad } from './$types'
import { error } from '@sveltejs/kit'
import { wordStored } from '$lib/i18n/stored-fact'
import { getLocale } from '$lib/paraglide/runtime'
import { refusalReport } from '$lib/server/errors/report'
import { emailPlatform } from '../../../../../../lib/core-modules/email/platform/service'
import { act, requireAdmin, requireMember } from '../../access.server'

/** One sent mail: who, what, from where, and its status timeline. */
export const load: PageServerLoad = async ({ locals, params }) => {
  await requireMember(locals)
  const store = emailPlatform().store
  const m = await store.getMessage(params.id)
  if (!m) error(404, 'No such mail')
  const events = await store.events(m.id)
  // A stored fact is worded in the reader's language; an older row keeps its stored text.
  const mailErrorText = wordStored(m.errorFact, m.error, getLocale())
  return {
    // Why sending failed, as stored on the mail (Amazon's or the sender's reason).
    mailError: mailErrorText
      ? refusalReport(mailErrorText, {
          attempted: `Sending the mail “${m.subject}” to ${m.toAddress}`,
          input: { id: m.id, status: m.status, source: m.source, sesMessageId: m.sesMessageId },
          cause: mailErrorText,
          nextSteps: [
            'This is the failure stored on the mail row (modules/email/platform/, the send path and the delivery-event handler write it); the status timeline on the page shows when it happened.',
          ],
        })
      : null,
    message: {
      id: m.id,
      to: m.toAddress,
      from: m.fromAddress,
      replyTo: m.replyTo,
      subject: m.subject,
      status: m.status,
      source: m.source,
      apiKeyName: m.apiKeyName,
      sesMessageId: m.sesMessageId,
      error: mailErrorText,
      scheduledAt: m.scheduledAt?.toISOString() ?? null,
      createdAt: m.createdAt.toISOString(),
      contentStored: m.contentStored,
      html: m.html,
      text: m.text,
      headers: m.headers ?? [],
    },
    events: events.map((e) => ({
      id: e.id,
      status: e.status,
      detail: e.detail,
      at: e.occurredAt.toISOString(),
    })),
  }
}

export const actions: Actions = {
  cancel: async ({ locals, params }) => {
    await requireAdmin(locals)
    return act('cancel', 'Cancelling a scheduled mail', async () => {
      await emailPlatform().cancelScheduled(params.id)
      return {}
    })
  },
}
