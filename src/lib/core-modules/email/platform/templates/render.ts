import type { LayoutFormat, TemplateFormat } from '$lib/server/db/email.schema'
import { brandValues, type EmailBrand } from './brand'
import { withEmailFonts } from './email-fonts'
import { readOwlDoc } from './owl/doc-schema'
import type { OwlIssue, OwlSlot } from './owl/format'
import { CONTENT_SLOT, hasOneContentSlot, substitute } from './variables'
import { absolutizeMailAssetUrls, hasMailAssetUrls } from '../design/asset-urls'

/**
 * Template rendering (Owlery's render-template-for-send, on MJML, HTML and
 * Owl): layout ∘ template → {{variables}} + {{brand.*}} → MJML compile →
 * html, plus the plain-text part. An `owl` template (the visual builder) has
 * no layout: its doc goes through the Owl pipeline with the brand as design
 * tokens, and its {{variables}} are filled after it (owl/render-template.ts).
 * Server only (MJML and linkedom are loaded lazily / server side).
 */

export type RenderInput = {
  template: { subject: string; format: TemplateFormat; body: string; textBody: string | null }
  layout: { format: LayoutFormat; body: string } | null
  variables: Record<string, string>
  brand: EmailBrand
}

export type RenderOutput = { subject: string; html: string; text: string }

/** What the builder needs beside the html: compiler issues, each section's slots and rendered root. */
export type OwlRenderExtras = {
  issues: OwlIssue[]
  sectionSlots: Record<string, OwlSlot[]>
  sectionHtml: Record<string, string>
}

/** Why a template cannot render, in words for the person editing or sending it. */
export class TemplateRenderError extends Error {
  constructor(
    message: string,
    readonly missing: string[] = [],
    readonly problems: string[] = [],
  ) {
    super(message)
    this.name = 'TemplateRenderError'
  }
}

/** Plain text from rendered html: block ends become line breaks, tags go, entities decode. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(style|script|head|title)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<a\s[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, label: string) => {
      const text = label.replace(/<[^>]+>/g, '').trim()
      return text && text !== href ? `${text} (${href})` : href
    })
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li|tr|table|section)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;|\u00a0/g, ' ')
    // The preheader's filler (zero-width non-joiners, Owl emails) is invisible: no text.
    .replace(/&zwnj;|&#8204;|\u200c/g, '')
    .replace(/&middot;/g, '·')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** Template body inside the layout's {{content}} slot (before variables). */
export function compose(templateBody: string, layout: RenderInput['layout'], format: TemplateFormat): string {
  if (!layout) return templateBody
  if (format === 'owl') throw new TemplateRenderError('An email built in the builder carries its own frame; it takes no layout.')
  if (layout.format !== format) {
    throw new TemplateRenderError(`The layout is ${layout.format.toUpperCase()} but the template is ${format.toUpperCase()}; use one format for both.`)
  }
  if (!hasOneContentSlot(layout.body)) throw new TemplateRenderError('The layout needs exactly one {{content}} placeholder.')
  return layout.body.replace(/\{\{\s*content\s*\}\}/, () => templateBody)
}

/** MJML → html; every validation problem is reported (the preview shows them, a send refuses them). */
async function compileMjml(source: string): Promise<{ html: string; problems: string[] }> {
  const { default: mjml2html } = await import('mjml')
  const out = await mjml2html(source, { validationLevel: 'soft', keepComments: false })
  return { html: out.html, problems: out.errors.map((e) => (e.line ? `Line ${e.line}: ${e.message}` : e.message)) }
}

/**
 * Renders a template for sending or previewing. A send refuses missing
 * variables (listing every one) and MJML problems; the editor preview
 * (`allowMissing`) shows them instead, leaving missing ones visible as {{name}}.
 */
export async function renderTemplate(
  input: RenderInput,
  opts: { allowMissing?: boolean } = {},
): Promise<RenderOutput & { missing: string[]; problems: string[]; owl?: OwlRenderExtras }> {
  const values = { ...brandValues(input.brand), ...input.variables }
  const subject = substitute(input.template.subject, values, { escape: false })
  const text = input.template.textBody === null ? null : substitute(input.template.textBody, values, { escape: false })
  const refuseMissing = (body: string[]): string[] => {
    const missing = [...new Set([...body, ...subject.missing, ...(text?.missing ?? [])])]
    if (missing.length > 0 && !opts.allowMissing) {
      throw new TemplateRenderError(`Missing variables: ${missing.join(', ')}. Pass them in "variables" or give them a fallback like {{ ${missing[0]} | "…" }}.`, missing)
    }
    return missing
  }
  const finish = (html: string) => ({
    subject: subject.output.replace(/[\r\n]+/g, ' ').trim(),
    html,
    text: text ? text.output : htmlToText(html),
  })

  if (input.template.format === 'owl') {
    if (input.layout) throw new TemplateRenderError('An email built in the builder carries its own frame; it takes no layout.')
    const read = readOwlDoc(input.template.body)
    if (!read.ok) throw new TemplateRenderError(`The email cannot be read: ${read.reason}`)
    const { renderOwlTemplate } = await import('./owl/render-template')
    const out = await renderOwlTemplate(read.doc, values, input.brand.tokens)
    const missing = refuseMissing(out.missing)
    return {
      ...finish(withEmailFonts(out.html, input.brand.fonts)),
      missing,
      problems: [],
      owl: { issues: out.issues, sectionSlots: out.sectionSlots, sectionHtml: out.sectionHtml },
    }
  }

  const composed = compose(input.template.body, input.layout, input.template.format)
  const body = substitute(composed, values, { escape: true, keep: [CONTENT_SLOT] })
  const missing = refuseMissing(body.missing)
  const compiled = input.template.format === 'mjml' ? await compileMjml(body.output) : { html: body.output, problems: [] }
  if (compiled.problems.length > 0 && !opts.allowMissing) {
    throw new TemplateRenderError('The MJML has errors; fix them in the template editor first.', [], compiled.problems)
  }
  return { ...finish(compiled.html), missing, problems: compiled.problems }
}

/**
 * The builder's own marks (slot names, ids, token references) left out of what leaves the app: nobody reading the
 * mail's source needs them, and they are a quarter of its size.
 */
const BUILDER_MARKS = /\sdata-owl-(?:id|component|role|slot|slot-type|slot-label|token|soft|example|boolean)(?:="[^"<>]*")?(?=[\s/>])/g
export const withoutBuilderMarks = (html: string): string => html.replace(/<[a-z][^>]*>/gi, (tag) => tag.replace(BUILDER_MARKS, ''))

/**
 * Links to mail assets made absolute under the company's origin (Owlery's absolutize-email-urls): what
 * leaves the app — a template send, a campaign mail, an export — must load its images without the app
 * around it. Every send path calls this one step. No origin while the mail links an asset: refused.
 */
export function withAbsoluteAssets(rendered: RenderOutput, origin: (() => string) | undefined): RenderOutput {
  const out = { ...rendered, html: withoutBuilderMarks(rendered.html) }
  if (!hasMailAssetUrls(out.html) && !hasMailAssetUrls(out.text)) return out
  if (!origin) throw new TemplateRenderError('This mail links to files in the email asset library, but the server has no public origin to link them under (ORIGIN).')
  const o = origin()
  return { subject: out.subject, html: absolutizeMailAssetUrls(out.html, o), text: absolutizeMailAssetUrls(out.text, o) }
}
