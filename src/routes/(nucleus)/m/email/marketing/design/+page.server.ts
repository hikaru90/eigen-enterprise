import { m } from '$lib/paraglide/messages.js'
import type { Actions, PageServerLoad } from './$types'
import { fail } from '@sveltejs/kit'
import { mailDesign } from '../../../../../../lib/core-modules/email/platform/design/live'
import { EMAIL_TOKEN_NAMES } from '../../../../../../lib/core-modules/email/platform/templates/brand'
import { emailPlatform } from '../../../../../../lib/core-modules/email/platform/service'
import { act, field, requireAdmin, requireMember } from '../../access.server'

/**
 * Marketing mail › Design (Owlery's design system, decision 2026-12-10: it lives with the emails
 * it shapes): the email design values on top of the Brand and the design notes the builder's AI
 * follows, a proposal from the company website to accept, the asset library (the public images,
 * logos and fonts emails link to) and the sections saved from the builder. Every change is the
 * matching email.* tool's service call (src/lib/kernel/ui-parity.ts).
 */
export const load: PageServerLoad = async ({ locals }) => {
  await requireMember(locals)
  const d = mailDesign()
  // First: it puts the design system's pictures into the asset library listed here.
  const brand = await emailPlatform().templates.brandEmail()
  const [design, assets, sections] = await Promise.all([d.design(), d.listAssets(), d.listSections()])
  return { brand: brand && brand.sections.length > 0 ? { name: brand.name, sections: brand.sections.map((s) => s.name) } : null, design, assets, sections, tokenNames: [...EMAIL_TOKEN_NAMES] }
}

export const actions: Actions = {
  /** email.design_update (notes). */
  notes: async ({ locals, request }) => {
    const me = await requireAdmin(locals)
    const form = await request.formData()
    return act('notes', 'Saving the email design notes', async () => {
      await mailDesign().updateDesign({ notes: String(form.get('notes') ?? '') }, me.userId)
      return {}
    })
  },
  /** email.design_update (tokens): a blank value follows the Brand again. */
  tokens: async ({ locals, request }) => {
    const me = await requireAdmin(locals)
    const form = await request.formData()
    const tokens: Record<string, string | null> = {}
    for (const name of EMAIL_TOKEN_NAMES) {
      if (!form.has(`token_${name}`)) continue
      const v = field(form, `token_${name}`)
      tokens[name] = v === '' ? null : v
    }
    return act('tokens', 'Saving the email design values', async () => {
      await mailDesign().updateDesign({ tokens }, me.userId)
      return {}
    })
  },
  /** email.design_accept. */
  accept: async ({ locals, request }) => {
    const me = await requireAdmin(locals)
    const form = await request.formData()
    const tokens = form.getAll('token').map(String)
    return act('accept', 'Accepting a proposed email design', async () => {
      await mailDesign().acceptProposal({ tokens, notes: form.get('notes') === 'on' }, me.userId)
      return {}
    })
  },
  /** email.design_proposal_dismiss. */
  dismiss: async ({ locals }) => {
    const me = await requireAdmin(locals)
    return act('dismiss', 'Dismissing a proposed email design', async () => {
      await mailDesign().dismissProposal(me.userId)
      return {}
    })
  },
  /** email.asset_update: rename and/or replace the file (multipart `file`). */
  asset: async ({ locals, request }) => {
    await requireAdmin(locals)
    const form = await request.formData()
    const file = form.get('file')
    const name = field(form, 'name')
    return act('asset', 'Changing a file of the email asset library', async () => {
      await mailDesign().updateAsset(field(form, 'id'), {
        ...(name ? { name } : {}),
        ...(file instanceof File && file.size > 0 ? { file: { filename: file.name, bytes: new Uint8Array(await file.arrayBuffer()) } } : {}),
      })
      return {}
    })
  },
  /** email.asset_delete (force when the person confirmed the emails that link to it). */
  deleteAsset: async ({ locals, request }) => {
    await requireAdmin(locals)
    const form = await request.formData()
    return act('deleteAsset', 'Deleting a file of the email asset library', async () => {
      const out = await mailDesign().deleteAsset(field(form, 'id'), form.get('force') === 'on')
      return { usedBy: out.usedBy }
    })
  },
  /** email.section_save (rename, description, html). */
  section: async ({ locals, request }) => {
    const me = await requireAdmin(locals)
    const form = await request.formData()
    const html = form.get('html')
    return act('section', 'Saving a saved email section', async () => {
      const s = await mailDesign().saveSection(
        { id: field(form, 'id'), name: field(form, 'name'), description: field(form, 'description') || null, ...(typeof html === 'string' && html.trim() ? { html } : {}) },
        me.userId,
      )
      return { sectionId: s.id }
    })
  },
  /** email.section_delete. */
  deleteSection: async ({ locals, request }) => {
    await requireAdmin(locals)
    const form = await request.formData()
    return act('deleteSection', 'Removing a saved email section', async () => {
      const out = await mailDesign().deleteSection(field(form, 'id'))
      return { keptIn: out.keptIn }
    })
  },
  /** email.section_reapply. */
  reapply: async ({ locals, request }) => {
    await requireAdmin(locals)
    const form = await request.formData()
    const id = field(form, 'id')
    if (!id) return fail(400, { action: 'reapply', error: m.email_design_which_section() })
    return act('reapply', 'Reapplying a saved section to the emails that use it', async () => {
      const out = await mailDesign().reapplySection(id)
      return { updated: out.updated }
    })
  },
}
