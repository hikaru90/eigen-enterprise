import type { Actions, PageServerLoad } from './$types'
import { redirect } from '@sveltejs/kit'
import { emailPlatform } from '../../../../../../../modules/email/platform/service'
import { act, field, requireAdmin, requireMember } from '../../access.server'

/**
 * Marketing mail › Emails: the emails built in the visual builder (templates in format `owl`,
 * Owlery's builder). Flows and the API send them like any template; Setup › Templates lists them too.
 */
export const load: PageServerLoad = async ({ locals }) => {
  await requireMember(locals)
  const templates = await emailPlatform().templates.listTemplates()
  return {
    emails: templates
      .filter((t) => t.format === 'owl')
      .map((t) => ({ id: t.id, name: t.name, subject: t.subject, updatedAt: t.updatedAt.toISOString() })),
  }
}

export const actions: Actions = {
  create: async ({ locals, request }) => {
    const me = await requireAdmin(locals)
    const form = await request.formData()
    const out = await act('create', 'Creating a marketing email in the builder', async () => {
      const t = await emailPlatform().templates.createTemplate(
        { name: field(form, 'name'), layoutId: null, format: 'owl' },
        me.userId,
      )
      return { id: t.id }
    })
    if ('id' in out && typeof out.id === 'string') throw redirect(303, `/m/email/marketing/emails/${out.id}`)
    return out
  },
}
