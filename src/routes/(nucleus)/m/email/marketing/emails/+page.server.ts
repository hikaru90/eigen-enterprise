import type { Actions, PageServerLoad } from './$types'
import { redirect } from '@sveltejs/kit'
import { emailPlatform } from '../../../../../../lib/core-modules/email/platform/service'
import { act, field, requireAdmin, requireMember } from '../../access.server'

/**
 * Marketing mail › Emails: the emails built in the visual builder (templates in format `owl`,
 * Owlery's builder) with their description and tags (filter by tag, edit tags in place). Flows and
 * the API send them like any template; Setup › Templates lists them too.
 */
export const load: PageServerLoad = async ({ locals }) => {
  await requireMember(locals)
  const templates = await emailPlatform().templates.listTemplates()
  return {
    emails: templates
      .filter((t) => t.format === 'owl')
      .map((t) => ({ id: t.id, name: t.name, subject: t.subject, description: t.description, tags: t.tags, updatedAt: t.updatedAt.toISOString() })),
  }
}

/** Tags as typed: comma separated. */
const tagsOf = (raw: string) => raw.split(',').map((t) => t.trim()).filter(Boolean)

export const actions: Actions = {
  /** An email's tags, edited in the list (Owlery's setTags): email.template_set_meta. */
  tags: async ({ locals, request }) => {
    await requireAdmin(locals)
    const form = await request.formData()
    return act('tags', 'Changing the tags of a marketing email', async () => {
      await emailPlatform().templates.setTemplateMeta(field(form, 'id'), { tags: tagsOf(field(form, 'tags')) })
      return {}
    })
  },
  create: async ({ locals, request }) => {
    const me = await requireAdmin(locals)
    const form = await request.formData()
    const out = await act('create', 'Creating a marketing email in the builder', async () => {
      const t = await emailPlatform().templates.createTemplate(
        { name: field(form, 'name'), layoutId: null, format: 'owl', description: field(form, 'description') || null, tags: tagsOf(field(form, 'tags')) },
        me.userId,
      )
      return { id: t.id }
    })
    if ('id' in out && typeof out.id === 'string') throw redirect(303, `/m/email/marketing/emails/${out.id}`)
    return out
  },
}
