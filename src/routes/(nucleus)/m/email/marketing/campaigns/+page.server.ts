import { wordStored } from '$lib/i18n/stored-fact'
import { getLocale } from '$lib/paraglide/runtime'
import type { Actions, PageServerLoad } from './$types'
import { redirect } from '@sveltejs/kit'
import { emailPlatform } from '../../../../../../lib/core-modules/email/platform/service'
import { act, field, requireAdmin, requireMember } from '../../access.server'

/**
 * Marketing mail › Campaigns (Owlery's campaigns): one email from Marketing mail › Emails (or any
 * template) sent once to everyone on some lists, now or later. Every member reads; the owner and admins
 * make and send them (the same service calls as the email.campaign_* tools).
 */
export const load: PageServerLoad = async ({ locals }) => {
  await requireMember(locals)
  const p = emailPlatform()
  const [campaigns, templates, lists] = await Promise.all([p.campaigns.list({ limit: 100 }), p.templates.listTemplates(), p.audience.listLists()])
  return {
    campaigns: campaigns.map((c) => ({
      id: c.id,
      name: c.name,
      status: c.status,
      templateName: c.templateName,
      lists: c.lists.map((l) => l.name),
      scheduledAt: c.scheduledAt?.toISOString() ?? null,
      finishedAt: c.finishedAt?.toISOString() ?? null,
      // Stored as a fact, worded in the reader's language; an older row keeps its stored text.
      pausedReason: wordStored(c.pausedReasonFact, c.pausedReason, getLocale()),
      stats: c.stats,
    })),
    templates: templates.map((t) => ({ id: t.id, name: t.name, builder: t.format === 'owl' })),
    lists: lists.map((l) => ({ id: l.id, name: l.name, subscribed: l.subscribed })),
  }
}

export const actions: Actions = {
  create: async ({ locals, request }) => {
    const me = await requireAdmin(locals)
    const form = await request.formData()
    const out = await act('create', 'Creating a marketing campaign', async () => {
      const listIds = form.getAll('listIds').filter((v): v is string => typeof v === 'string' && v !== '')
      const c = await emailPlatform().campaigns.create(
        { name: field(form, 'name'), templateId: field(form, 'templateId') || null, listIds },
        { principalId: me.userId, via: 'ui' },
      )
      return { id: c.id }
    })
    if ('id' in out && typeof out.id === 'string') throw redirect(303, `/m/email/marketing/campaigns/${out.id}`)
    return out
  },
}
