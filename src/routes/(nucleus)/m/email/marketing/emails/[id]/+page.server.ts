import type { Actions, PageServerLoad } from './$types'
import { error, redirect } from '@sveltejs/kit'
import { z } from 'zod'
import { emailPlatform } from '../../../../../../../../modules/email/platform/service'
import { readOwlDoc } from '../../../../../../../../modules/email/platform/templates/owl/doc-schema'
import { TemplateError } from '../../../../../../../../modules/email/platform/templates/service'
import { act, field, requireAdmin, requireMember } from '../../../access.server'

/**
 * The visual email builder (Owlery's OwlStudio) for one email (a template in format `owl`):
 * the doc, the brand's section library and colours, the test values. Saving is
 * email.template_update, the test email.template_send_test, delete email.template_delete.
 */
export const load: PageServerLoad = async ({ locals, params, parent }) => {
  // May redirect below: let the layouts finish first (route-redirects-guard).
  await parent()
  await requireMember(locals)
  const t = emailPlatform().templates
  const template = await emailPlatform().store.getTemplate(params.id)
  if (!template) error(404, 'No such email')
  if (template.format !== 'owl') redirect(307, `/m/email/templates/${template.id}`)
  const read = readOwlDoc(template.body)
  if (!read.ok) error(500, `The builder document of “${template.name}” is broken: ${read.reason}`)
  const [library, brand] = await Promise.all([t.owlLibrary(), t.brand()])
  return {
    template: {
      id: template.id,
      name: template.name,
      subject: template.subject,
      doc: read.doc,
      sampleVariables: template.sampleVariables,
    },
    library: library.sections.map((s) => ({ key: s.key, name: s.name, description: s.description, html: s.html })),
    brandTokens: brand.tokens,
  }
}

const sample = z.record(z.string(), z.string())

/** The builder's form: name, subject, the doc (JSON) and the test values; always format owl, never a layout. */
function draftFrom(form: FormData) {
  let sampleVariables: Record<string, string>
  try {
    sampleVariables = sample.parse(JSON.parse(field(form, 'sampleVariables') || '{}'))
  } catch {
    throw new TemplateError('The test values must be plain text.')
  }
  return {
    name: field(form, 'name'),
    subject: field(form, 'subject'),
    format: 'owl',
    body: String(form.get('body') ?? ''),
    textBody: null,
    layoutId: null,
    sampleVariables,
  }
}

export const actions: Actions = {
  save: async ({ locals, params, request }) => {
    await requireAdmin(locals)
    const form = await request.formData()
    return act('save', 'Saving a marketing email in the builder', async () => {
      await emailPlatform().templates.updateTemplate(params.id, draftFrom(form))
      return {}
    })
  },
  /** Saves, then sends the saved email with the test values to the signed-in admin. */
  test: async ({ locals, params, request }) => {
    const me = await requireAdmin(locals)
    const form = await request.formData()
    return act('test', 'Sending a test of a marketing email', async () => {
      const t = emailPlatform().templates
      await t.updateTemplate(params.id, draftFrom(form))
      const out = await t.sendTest(params.id, me.email)
      return { sentTo: me.email, status: out.status }
    })
  },
  delete: async ({ locals, params }) => {
    await requireAdmin(locals)
    await emailPlatform().templates.deleteTemplate(params.id)
    throw redirect(303, '/m/email/marketing/emails')
  },
}
