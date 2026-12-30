import { m } from '$lib/paraglide/messages.js'
import type { Actions, PageServerLoad } from './$types'
import { error, redirect } from '@sveltejs/kit'
import { z } from 'zod'
import { emailPlatform } from '../../../../../../../lib/core-modules/email/platform/service'
import { readOwlDoc } from '../../../../../../../lib/core-modules/email/platform/templates/owl/doc-schema'
import { TemplateError } from '../../../../../../../lib/core-modules/email/platform/templates/service'
import { emailUses, sendEmailToLists } from '../../../../../../../lib/core-modules/email/platform/campaigns/send-check'
import { CampaignError } from '../../../../../../../lib/core-modules/email/platform/campaigns/service'
import { brandValues } from '../../../../../../../lib/core-modules/email/platform/templates/brand'
import { builderLibrary } from '../../../../../../../lib/core-modules/email/platform/design/ai-live'
import { mailDesign } from '../../../../../../../lib/core-modules/email/platform/design/live'
import { act, field, requireAdmin, requireMember } from '../../../access.server'

/**
 * The visual email builder (Owlery's OwlStudio) for one email (a template in format `owl`):
 * the doc, the section library (starters and the company's saved sections) in the email design,
 * the asset library's images, the test values. Saving is email.template_update, the test
 * email.template_send_test, delete email.template_delete, "Save as section" email.section_save;
 * uploads go to /api/mail/asset-upload (email.asset_upload), the AI panels to ./ai/* (drafts
 * the person saves).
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
  if (!read.ok) error(500, m.email_builder_doc_of_broken({ name: template.name, reason: read.reason }))
  const p = emailPlatform()
  const [library, look, brand, assets, lists, senders, uses, listed] = await Promise.all([
    builderLibrary(),
    t.owlLook(),
    t.brand(),
    mailDesign().listAssets(),
    p.audience.listLists(),
    p.owlery.isConfigured().then((ok) => (ok ? p.listSenders() : [])),
    emailUses(p),
    t.listTemplates(),
  ])
  return {
    template: {
      id: template.id,
      name: template.name,
      subject: template.subject,
      description: template.description ?? '',
      tags: template.tags,
      doc: read.doc,
      sampleVariables: template.sampleVariables,
    },
    /** People get it as it is (a flow, a planned send, a list's confirmation mail): then nothing saves by itself. */
    use: uses(template.id),
    /** Every tag in use, for the suggestions. */
    tags: [...new Set(listed.flatMap((x) => x.tags))].sort((a, b) => a.localeCompare(b)),
    lists: lists.map((l) => ({ id: l.id, name: l.name, subscribed: l.subscribed })),
    senders: senders.map((s) => ({ address: s.address, name: s.displayName, isDefault: s.isDefault })),
    companyName: brandValues(brand)['brand.companyName'] ?? '',
    library: library.starters,
    /** What a section's picture needs beside its HTML. */
    look,
    /** The backgrounds a section's box may have (the design system's colour rules). */
    grounds: library.grounds,
    /** The company's saved sections (key = the saved section's id), in the email design. */
    saved: library.saved,
    /** The asset library's images and logos (image slots and <img> take their path). */
    assets: assets.filter((a) => a.kind !== 'font').map((a) => ({ id: a.id, kind: a.kind, name: a.name, path: a.path })),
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
    throw new TemplateError(m.email_test_values_plain())
  }
  return {
    name: field(form, 'name'),
    subject: field(form, 'subject'),
    format: 'owl',
    body: String(form.get('body') ?? ''),
    textBody: null,
    layoutId: null,
    sampleVariables,
    description: field(form, 'description') || null,
    tags: field(form, 'tags')
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean),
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
  /**
   * Sends the saved email to any address (Owlery's "send preview"): its test values plus the
   * recipient's email and the first and last name given (email.send_template).
   */
  sendTo: async ({ locals, params, request }) => {
    await requireAdmin(locals)
    const form = await request.formData()
    const to = field(form, 'to')
    return act('sendTo', 'Sending a marketing email to an address', async () => {
      const t = emailPlatform().templates
      const saved = await t.getTemplate(params.id)
      const firstName = field(form, 'firstName')
      const lastName = field(form, 'lastName')
      const variables = { ...saved.sampleVariables, email: to, ...(firstName ? { firstName } : {}), ...(lastName ? { lastName } : {}) }
      const out = await t.send({ templateId: params.id, to, variables, source: 'test' })
      return { sentTo: to, status: out.status }
    })
  },
  /**
   * "Send…": the saved email to everyone subscribed on the lists, now or at a time (email.campaign_create, then
   * email.campaign_schedule); its results are on the campaign's page, where this goes next.
   */
  send: async ({ locals, params, request }) => {
    const me = await requireAdmin(locals)
    const form = await request.formData()
    const out = await act('send', 'Sending a marketing email to lists', async () => {
      const listIds = form.getAll('listIds').filter((v): v is string => typeof v === 'string' && v !== '')
      const at = field(form, 'at')
      const when = at ? new Date(at) : null
      if (when && Number.isNaN(when.getTime())) throw new CampaignError(m.email_campaign_send_at_unreadable())
      return await sendEmailToLists(emailPlatform(), { templateId: params.id, listIds, from: field(form, 'from') || null, at: when }, { principalId: me.userId })
    })
    if ('campaignId' in out && typeof out.campaignId === 'string') redirect(303, `/m/email/marketing/campaigns/${out.campaignId}`)
    return out
  },
  /** Saves a section of this email to the library (email.section_save; with id: updates that saved section). */
  saveSection: async ({ locals, request }) => {
    const me = await requireAdmin(locals)
    const form = await request.formData()
    return act('saveSection', 'Saving a section of a marketing email to the library', async () => {
      const id = field(form, 'id')
      const s = await mailDesign().saveSection(
        { ...(id ? { id } : {}), name: field(form, 'name'), description: field(form, 'description') || null, html: String(form.get('html') ?? '') },
        me.userId,
      )
      return { section: { key: s.id, name: s.name, description: s.description ?? '', html: s.html } }
    })
  },
  delete: async ({ locals, params }) => {
    await requireAdmin(locals)
    await emailPlatform().templates.deleteTemplate(params.id)
    throw redirect(303, '/m/email/marketing/emails')
  },
}
