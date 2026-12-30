import type { Actions, PageServerLoad } from './$types'
import { redirect } from '@sveltejs/kit'
import { m } from '$lib/paraglide/messages.js'
import { emailUses } from '../../../../../../lib/core-modules/email/platform/campaigns/send-check'
import { emailPlatform } from '../../../../../../lib/core-modules/email/platform/service'
import { EMAIL_LAYOUT_KEYS } from '../../../../../../lib/core-modules/email/platform/templates/owl/sections'
import { TemplateError } from '../../../../../../lib/core-modules/email/platform/templates/service'
import { act, field, requireAdmin, requireMember } from '../../access.server'

/**
 * Marketing mail › Emails, the studio's start page: say what to send, start from a layout, or go on with an email
 * (a picture each, with where it is in use, its tags to filter by and edit in place). They are templates in format
 * `owl`: flows and the API send them like any template; Setup › Templates lists them too.
 */
export const load: PageServerLoad = async ({ locals }) => {
  await requireMember(locals)
  const p = emailPlatform()
  const [templates, uses, layouts] = await Promise.all([p.templates.listTemplates(), emailUses(p), p.templates.owlLayouts()])
  return {
    layouts,
    emails: templates
      .filter((t) => t.format === 'owl')
      .map((t) => ({
        id: t.id,
        name: t.name,
        subject: t.subject,
        description: t.description,
        tags: t.tags,
        updatedAt: t.updatedAt.toISOString(),
        use: uses(t.id).state,
      }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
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
  /** A new email from a layout (`start`), or an empty one the AI writes in the editor (email.template_create). */
  create: async ({ locals, request }) => {
    const me = await requireAdmin(locals)
    const form = await request.formData()
    const out = await act('create', 'Creating a marketing email in the builder', async () => {
      const wanted = field(form, 'start')
      const start = (['brand', ...EMAIL_LAYOUT_KEYS] as const).find((k) => k === wanted)
      if (wanted && !start) throw new TemplateError(m.email_layout_unknown({ name: wanted }))
      const t = await emailPlatform().templates.createTemplate(
        { name: field(form, 'name'), layoutId: null, format: 'owl', description: field(form, 'description') || null, tags: tagsOf(field(form, 'tags')), ...(start ? { start } : {}) },
        me.userId,
      )
      return { id: t.id }
    })
    if ('id' in out && typeof out.id === 'string') throw redirect(303, `/m/email/marketing/emails/${out.id}`)
    return out
  },
}
