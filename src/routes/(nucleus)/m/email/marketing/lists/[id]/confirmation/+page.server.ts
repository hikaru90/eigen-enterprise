import type { Actions, PageServerLoad } from './$types'
import { error, redirect } from '@sveltejs/kit'
import { AudienceError } from '../../../../../../../../lib/core-modules/email/platform/flows/service'
import { emailPlatform } from '../../../../../../../../lib/core-modules/email/platform/service'
import { act, field, requireAdmin, requireMember } from '../../../../access.server'

/**
 * A list's confirmation mail (Owlery's contacts/[id]/double-opt-in): the
 * sender, the subject, and the mail itself — the built-in one, or a template,
 * e.g. one designed in the builder, with the {{ confirm_url }} button.
 */
export const load: PageServerLoad = async ({ locals, params }) => {
  await requireMember(locals)
  const p = emailPlatform()
  const list = await p.audience.getList(params.id).catch((err: unknown) => {
    if (err instanceof AudienceError) error(404, 'No such list')
    throw err
  })
  const [templates, senders] = await Promise.all([
    p.templates.listTemplates(),
    p.owlery.isConfigured().then((ok) => (ok ? p.listSenders() : [])),
  ])
  return {
    list: { id: list.id, name: list.name, doubleOptIn: list.doubleOptIn, from: list.doiFrom, subject: list.doiSubject, templateId: list.doiTemplateId },
    templates: templates.map((t) => ({ id: t.id, name: t.name, format: t.format })),
    senders: senders.map((s) => ({ address: s.address, isDefault: s.isDefault })),
  }
}

export const actions: Actions = {
  save: async ({ locals, params, request }) => {
    await requireAdmin(locals)
    const form = await request.formData()
    return act('save', 'Saving a list’s confirmation mail', async () => {
      await emailPlatform().audience.setDoubleOptInMail(params.id, {
        from: field(form, 'from') || null,
        subject: field(form, 'subject') || null,
        templateId: field(form, 'templateId') || null,
      })
      return {}
    })
  },
  design: async ({ locals, params }) => {
    const me = await requireAdmin(locals)
    const out = await act('design', 'Making a builder email for a list’s confirmation mail', async () =>
      emailPlatform().audience.createDoubleOptInTemplate(params.id, me.userId),
    )
    if ('templateId' in out && typeof out.templateId === 'string') throw redirect(303, `/m/email/marketing/emails/${out.templateId}`)
    return out
  },
}
