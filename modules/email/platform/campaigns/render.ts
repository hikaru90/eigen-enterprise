import type { EmailBrand } from '../templates/brand'
import type { LayoutRow, TemplateRow } from '../store'
import { readOwlDoc } from '../templates/owl/doc-schema'
import { serializeOwlDoc } from '../templates/owl/studio'
import { renderTemplate, TemplateRenderError, withAbsoluteAssets, type RenderOutput } from '../templates/render'
import { escapeHtml, templateVariables } from '../templates/variables'

/**
 * A campaign's mail for one recipient (Owlery's renderCampaignHtmlForContact): the saved template in
 * any format, with the campaign's subject and preheader overrides, rendered with the recipient's
 * variables through the same renderer every template send uses (missing variables refused).
 */

/** The unsubscribe placeholders a campaign email must carry (eigenEnterprise's and Owlery's name). */
export const UNSUBSCRIBE_VARIABLES = ['unsubscribe_url', 'owlery_unsubscribe_url'] as const

export type CampaignContent = {
  template: Pick<TemplateRow, 'subject' | 'format' | 'body' | 'textBody'>
  layout: Pick<LayoutRow, 'format' | 'body'> | null
  /** The campaign's subject override (may hold {{ variables }}); null = the template's. */
  subject: string | null
  /** The campaign's preheader override; null = the template's own (if any). */
  preheader: string | null
  brand: EmailBrand
}

/** Hidden preview text right after <body> (or at the start): what mail apps show next to the subject. */
export function injectPreheader(html: string, preheader: string): string {
  const div = `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${escapeHtml(preheader)}</div>`
  const body = /<body\b[^>]*>/i.exec(html)
  if (!body) return div + html
  const at = body.index + body[0].length
  return html.slice(0, at) + div + html.slice(at)
}

/** The template with the campaign's overrides applied (an owl email takes the preheader into its document). */
export function withOverrides(c: Pick<CampaignContent, 'template' | 'subject' | 'preheader'>): CampaignContent['template'] {
  const subject = c.subject?.trim() ? c.subject : c.template.subject
  if (c.template.format !== 'owl' || c.preheader === null) return { ...c.template, subject }
  const read = readOwlDoc(c.template.body)
  if (!read.ok) throw new TemplateRenderError(`The email cannot be read: ${read.reason}`)
  return { ...c.template, subject, body: serializeOwlDoc({ ...read.doc, preheader: c.preheader }) }
}

/** Whether the email (with the campaign's subject) carries an unsubscribe link placeholder. */
export function hasUnsubscribeLink(variables: { name: string }[]): boolean {
  return variables.some((v) => (UNSUBSCRIBE_VARIABLES as readonly string[]).includes(v.name))
}

/** The variables the campaign's subject override adds to the template's own. */
export function subjectVariables(subject: string | null): { name: string; required: boolean }[] {
  return subject?.trim() ? templateVariables(subject) : []
}

/**
 * One recipient's mail; throws TemplateRenderError when a variable is missing or the email cannot compile.
 * Asset links (/api/mail/assets/…) are made absolute under `origin`, the same step as every template send.
 */
export async function renderCampaignMail(c: CampaignContent, variables: Record<string, string>, origin: () => string): Promise<RenderOutput> {
  const template = withOverrides(c)
  const out = await renderTemplate({ template, layout: c.layout, variables, brand: c.brand })
  const html = c.preheader !== null && c.preheader !== '' && template.format !== 'owl' ? injectPreheader(out.html, c.preheader) : out.html
  return withAbsoluteAssets({ subject: out.subject, html, text: out.text }, origin)
}

/** The check before a campaign is scheduled: the email compiles (variables may still be missing here). */
export async function previewCampaignMail(c: CampaignContent, variables: Record<string, string>) {
  const template = withOverrides(c)
  const out = await renderTemplate({ template, layout: c.layout, variables, brand: c.brand }, { allowMissing: true })
  const html = c.preheader !== null && c.preheader !== '' && template.format !== 'owl' ? injectPreheader(out.html, c.preheader) : out.html
  return { ...out, html }
}
