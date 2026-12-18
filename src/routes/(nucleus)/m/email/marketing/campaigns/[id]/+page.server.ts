import { wordStored } from '$lib/i18n/stored-fact'
import { getLocale } from '$lib/paraglide/runtime'
import { m } from '$lib/paraglide/messages.js'
import type { Actions, PageServerLoad } from './$types'
import { error, redirect } from '@sveltejs/kit'
import {
  CampaignError,
  CampaignNotFoundError,
} from '../../../../../../../lib/core-modules/email/platform/campaigns/service'
import { emailPlatform } from '../../../../../../../lib/core-modules/email/platform/service'
import { act, field, requireAdmin, requireMember } from '../../../access.server'

/**
 * One campaign: its settings (email, lists, sender, reply-to, subject and preview-text overrides, the
 * sending pace), send now or at a time, pause, resume, delete; its results from Amazon SES events and —
 * for the owner and admins, like Marketing mail › Sent — every recipient's delivery record.
 */
export const load: PageServerLoad = async ({ locals, params }) => {
  const me = await requireMember(locals)
  const p = emailPlatform()
  const c = await p.campaigns.get(params.id).catch((err: unknown) => {
    if (err instanceof CampaignNotFoundError) error(404, 'No such campaign')
    throw err
  })
  const [templates, lists, senders, recipients] = await Promise.all([
    p.templates.listTemplates(),
    p.audience.listLists(),
    p.owlery.isConfigured().then((ok) => (ok ? p.listSenders() : [])),
    me.isAdmin ? p.campaigns.recipients(c.id, { limit: 200 }) : Promise.resolve([]),
  ])
  const iso = (d: Date | null) => d?.toISOString() ?? null
  return {
    campaign: {
      id: c.id,
      name: c.name,
      status: c.status,
      templateId: c.templateId,
      templateName: c.templateName,
      listIds: c.lists.map((l) => l.id),
      lists: c.lists,
      fromAddress: c.fromAddress,
      replyTo: c.replyTo,
      subject: c.subject,
      preheader: c.preheader,
      scheduledAt: iso(c.scheduledAt),
      startedAt: iso(c.startedAt),
      finishedAt: iso(c.finishedAt),
      // Stored as a fact, worded in the reader's language; an older row keeps its stored text.
      pausedReason: wordStored(c.pausedReasonFact, c.pausedReason, getLocale()),
      batchSize: c.batchSize,
      batchWindowMinutes: c.batchWindowMinutes,
      sendRate: c.sendRate,
      stats: c.stats,
    },
    templates: templates.map((t) => ({ id: t.id, name: t.name, subject: t.subject, builder: t.format === 'owl' })),
    lists: lists.map((l) => ({ id: l.id, name: l.name, subscribed: l.subscribed })),
    senders: senders.map((s) => s.address),
    recipients: recipients.map((r) => ({
      id: r.id,
      email: r.email,
      status: r.status,
      error: r.error,
      messageId: r.messageId,
      sentAt: iso(r.sentAt),
      deliveredAt: iso(r.deliveredAt),
      openedAt: iso(r.openedAt),
      clickedAt: iso(r.clickedAt),
      bouncedAt: iso(r.bouncedAt),
      complainedAt: iso(r.complainedAt),
      unsubscribedAt: iso(r.unsubscribedAt),
    })),
  }
}

/** A whole-number form field, or the reason it is not one. */
function whole(form: FormData, key: string, label: string): number {
  const v = Number(field(form, key))
  if (!Number.isInteger(v)) throw new CampaignError(m.email_campaign_whole_number({ label }))
  return v
}

export const actions: Actions = {
  save: async ({ locals, params, request }) => {
    const me = await requireAdmin(locals)
    const form = await request.formData()
    return act('save', 'Saving a marketing campaign', async () => {
      const listIds = form.getAll('listIds').filter((v): v is string => typeof v === 'string' && v !== '')
      await emailPlatform().campaigns.update(
        params.id,
        {
          name: field(form, 'name'),
          templateId: field(form, 'templateId') || null,
          ...(form.has('listsShown') ? { listIds } : {}),
          fromAddress: field(form, 'from') || null,
          replyTo: field(form, 'replyTo') || null,
          subject: field(form, 'subject') || null,
          preheader: field(form, 'preheader') || null,
          batchSize: whole(form, 'batchSize', m.email_campaign_field_batch_size()),
          batchWindowMinutes: whole(form, 'batchWindowMinutes', m.email_campaign_field_batch_window()),
          sendRate: whole(form, 'sendRate', m.email_campaign_field_send_rate()),
        },
        { principalId: me.userId },
      )
      return {}
    })
  },
  schedule: async ({ locals, params, request }) => {
    const me = await requireAdmin(locals)
    const form = await request.formData()
    return act('schedule', 'Sending or scheduling a marketing campaign', async () => {
      const at = field(form, 'at')
      let when: Date | null = null
      if (at) {
        when = new Date(at)
        if (Number.isNaN(when.getTime())) throw new CampaignError(m.email_campaign_send_at_unreadable())
      }
      const c = await emailPlatform().campaigns.schedule(params.id, when, { principalId: me.userId })
      return { status: c.status }
    })
  },
  pause: async ({ locals, params }) => {
    const me = await requireAdmin(locals)
    return act('pause', 'Pausing a marketing campaign', async () => {
      const c = await emailPlatform().campaigns.pause(params.id, { principalId: me.userId })
      return { status: c.status }
    })
  },
  resume: async ({ locals, params }) => {
    const me = await requireAdmin(locals)
    return act('resume', 'Resuming a marketing campaign', async () => {
      const c = await emailPlatform().campaigns.resume(params.id, { principalId: me.userId })
      return { status: c.status }
    })
  },
  delete: async ({ locals, params }) => {
    const me = await requireAdmin(locals)
    const out = await act('delete', 'Deleting a marketing campaign', async () => {
      await emailPlatform().campaigns.delete(params.id, { principalId: me.userId })
      return { deleted: true }
    })
    if ('deleted' in out && out.deleted === true) throw redirect(303, '/m/email/marketing/campaigns')
    return out
  },
}
