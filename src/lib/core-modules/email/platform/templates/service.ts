import type { OwleryService } from '../../owlery/service'
import type { EmailStore, LayoutRow, TemplateRow } from '../store'
import { brandValues, type EmailBrand } from './brand'
import type { BrandEmail } from '../design/brand-email'
import type { EmailLogo, NewEmailLayout } from './owl/library'
import { LAYOUT_FORMATS, TEMPLATE_FORMATS, type LayoutFormat, type TemplateFormat } from '$lib/server/db/email.schema'
import type { SendMailInput, SendMailResult } from '$lib/server/mail/company-mail'
import { renderTemplate, TemplateRenderError, withAbsoluteAssets, type RenderOutput } from './render'
import { STARTER_LAYOUT, STARTER_TEMPLATE, standaloneStarter } from './starters'
import { hasOneContentSlot, substitute, templateVariables } from './variables'
import { emailFontCss, withEmailFonts } from './email-fonts'
import { m } from '$lib/paraglide/messages.js'
import { readOwlDoc } from './owl/doc-schema'
import { owlDocTexts, serializeOwlDoc } from './owl/studio'

/**
 * Templates and layouts (plan/phase-polish-1.md P-6, E-P2): CRUD, preview,
 * test send, and the send-by-template path every caller (API, assistant,
 * flows) uses — rendered here, delivered through OwleryService.send. A
 * template is MJML, HTML, or `owl`: an email built in the visual builder
 * (Email › Marketing mail › Emails), its body the builder's JSON document.
 */

export class TemplateError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TemplateError'
  }
}

export type TemplateDraft = {
  name: string
  subject: string
  /** mjml | html | owl — checked here, so form and JSON input pass through as text. */
  format: string
  body: string
  textBody: string | null
  layoutId: string | null
  sampleVariables: Record<string, string>
  /** What the email is for (Owlery's prompt); unchanged when left out. */
  description?: string | null
  /** Its tags; unchanged when left out. */
  tags?: string[]
}

const TAG_MAX_LENGTH = 40
const TAG_MAX_COUNT = 20

/** Tags as stored (Owlery's normalizeTemplateTags): trimmed, lower case, unique, at most 20 of 40 characters. */
export function normalizeTemplateTags(raw: readonly string[]): string[] {
  const out: string[] = []
  for (const value of raw) {
    const tag = String(value).trim().toLowerCase().slice(0, TAG_MAX_LENGTH)
    if (!tag || out.includes(tag)) continue
    out.push(tag)
    if (out.length >= TAG_MAX_COUNT) break
  }
  return out
}

function checkDescription(d: string | null | undefined): string | null {
  const v = d?.trim() || null
  if (v && v.length > 2000) throw new TemplateError('The description may be at most 2,000 characters.')
  return v
}

export type TemplateSendInput = Omit<SendMailInput, 'subject' | 'html' | 'text' | 'templateId'> & {
  templateId: string
  variables: Record<string, string>
  /** Replaces the template's subject (a flow's send node, a list's confirmation mail); {{ variables }} work. */
  subject?: string
}

export type TemplateServiceDeps = {
  store: EmailStore
  owlery: OwleryService
  brand: () => Promise<EmailBrand>
  /** The company's design system for emails (Brand › Design system); null without one. */
  brandEmail?: () => Promise<BrandEmail | null>
  /** The company's logo in the email asset library, for new emails; null without one. */
  logo?: () => Promise<EmailLogo | null>
  /**
   * This server's public origin (ORIGIN): a rendered mail's links to mail assets
   * (/api/mail/assets/…) are made absolute under it, since mail clients have no page origin.
   */
  origin?: () => string
  /** The names of the contact lists whose confirmation mail is this template (deleting it is refused then). */
  confirmationOf?: (templateId: string) => Promise<string[]>
}

function checkFormat(format: string): TemplateFormat {
  if (!(TEMPLATE_FORMATS as readonly string[]).includes(format)) throw new TemplateError('The format is MJML, HTML or owl (the email builder).')
  return format as TemplateFormat
}

function checkLayoutFormat(format: string): LayoutFormat {
  if (!(LAYOUT_FORMATS as readonly string[]).includes(format)) throw new TemplateError('A layout is written in MJML or HTML.')
  return format as LayoutFormat
}

/** Sample values every new builder email starts with: a name and the unsubscribe link its footer needs. */
const OWL_SAMPLE_VARIABLES: Record<string, string> = { firstName: 'Ada', unsubscribe_url: 'https://example.com/unsubscribe' }

export class TemplateService {
  constructor(private readonly deps: TemplateServiceDeps) {}

  brand(): Promise<EmailBrand> {
    return this.deps.brand()
  }

  /** The company's design system for emails; null when it has none. */
  async brandEmail(): Promise<BrandEmail | null> {
    return (await this.deps.brandEmail?.()) ?? null
  }

  /** The logo of the email library, else the design system's; without one the company's name stands there, so no email starts with a gap. */
  private async logo(): Promise<EmailLogo | null> {
    const logo = await this.deps.logo?.()
    if (logo) return logo
    const ofBrand = (await this.brandEmail())?.logo
    if (ofBrand) return { path: ofBrand, name: (await this.deps.brand()).companyName ?? m.email_seclabel_logo() }
    const { companyName } = await this.deps.brand()
    return companyName ? { path: null, name: companyName } : null
  }

  // ─── layouts ───────────────────────────────────────────────────────────────

  listLayouts(): Promise<LayoutRow[]> {
    return this.deps.store.listLayouts()
  }

  async getLayout(id: string): Promise<LayoutRow> {
    const l = await this.deps.store.getLayout(id)
    if (!l) throw new TemplateError('That layout does not exist (any more).')
    return l
  }

  /** A new layout, starting from the Brand starter. */
  createLayout(name: string, createdBy: string): Promise<LayoutRow> {
    return this.deps.store.insertLayout({
      name: name.trim() || STARTER_LAYOUT.name,
      format: STARTER_LAYOUT.format,
      body: STARTER_LAYOUT.body,
      createdBy,
    })
  }

  async updateLayout(id: string, patch: { name: string; format: string; body: string }): Promise<LayoutRow> {
    const format = checkLayoutFormat(patch.format)
    if (!patch.name.trim()) throw new TemplateError('Give the layout a name.')
    if (!hasOneContentSlot(patch.body)) throw new TemplateError('A layout needs exactly one {{ content }} placeholder: that is where each template goes.')
    const users = (await this.deps.store.templatesUsingLayout(id)).filter((t) => t.format !== format)
    if (users.length > 0) {
      throw new TemplateError(`${users.map((t) => t.name).join(', ')} ${users.length === 1 ? 'is' : 'are'} ${users[0]!.format.toUpperCase()}; a layout and its templates share one format.`)
    }
    return this.deps.store.updateLayout(id, { name: patch.name.trim(), format, body: patch.body })
  }

  async deleteLayout(id: string): Promise<void> {
    const users = await this.deps.store.templatesUsingLayout(id)
    if (users.length > 0) throw new TemplateError(`Still used by ${users.map((t) => t.name).join(', ')}. Pick another layout for them first.`)
    await this.deps.store.deleteLayout(id)
  }

  // ─── templates ─────────────────────────────────────────────────────────────

  listTemplates(): Promise<TemplateRow[]> {
    return this.deps.store.listTemplates()
  }

  async getTemplate(id: string): Promise<TemplateRow> {
    const t = await this.deps.store.getTemplate(id)
    if (!t) throw new TemplateError('That template does not exist (any more).')
    return t
  }

  /**
   * A new template from the Welcome starter, inside the given layout (or standalone), or —
   * format `owl` — a builder email from the layout chosen (`start`); without one, the design system's email
   * layout, or the base layout with a heading, a paragraph, a button and the footer, in the brand.
   */
  async createTemplate(
    input: { name: string; layoutId: string | null; format?: string; description?: string | null; tags?: string[]; start?: NewEmailLayout },
    createdBy: string,
  ): Promise<TemplateRow> {
    const meta = {
      ...(input.description !== undefined ? { description: checkDescription(input.description) } : {}),
      ...(input.tags !== undefined ? { tags: normalizeTemplateTags(input.tags) } : {}),
    }
    if (input.format !== undefined && checkFormat(input.format) === 'owl') {
      if (input.layoutId) throw new TemplateError('An email built in the builder carries its own frame; it takes no layout.')
      const [{ newOwlDoc }, { withElementIds }] = await Promise.all([import('./owl/library'), import('./owl/section-library')])
      const brand = await this.deps.brand()
      return this.deps.store.insertTemplate({
        name: input.name.trim() || 'Newsletter',
        subject: brand.companyName ? m.email_new_subject({ company: brand.companyName }) : m.email_sectext_masthead_dateline(),
        format: 'owl',
        body: serializeOwlDoc(withElementIds(newOwlDoc(brand.tokens, await this.brandEmail(), { ...(input.start ? { layout: input.start } : {}), logo: await this.logo() }))),
        textBody: null,
        layoutId: null,
        sampleVariables: OWL_SAMPLE_VARIABLES,
        createdBy,
        ...meta,
      })
    }
    if (input.start) throw new TemplateError('Only an email for the builder (format owl) starts from one of its layouts.')
    const layout = input.layoutId ? await this.getLayout(input.layoutId) : null
    if (layout && input.format !== undefined && input.format !== layout.format) {
      throw new TemplateError(`The layout “${layout.name}” is ${layout.format.toUpperCase()}; a template inside it is ${layout.format.toUpperCase()} too.`)
    }
    const format = layout?.format ?? (input.format === undefined ? STARTER_TEMPLATE.format : checkLayoutFormat(input.format))
    return this.deps.store.insertTemplate({
      name: input.name.trim() || STARTER_TEMPLATE.name,
      subject: STARTER_TEMPLATE.subject,
      format,
      body: layout ? (format === 'mjml' ? STARTER_TEMPLATE.body : '<p>Welcome, {{ firstName | "there" }}!</p>') : standaloneStarter(format),
      textBody: null,
      layoutId: layout?.id ?? null,
      sampleVariables: STARTER_TEMPLATE.sampleVariables,
      createdBy,
      ...meta,
    })
  }

  private async validateDraft(d: TemplateDraft): Promise<{ format: TemplateFormat; layout: LayoutRow | null }> {
    const format = checkFormat(d.format)
    if (!d.name.trim()) throw new TemplateError('Give the template a name.')
    if (!d.subject.trim()) throw new TemplateError('The subject is required.')
    if (!d.body.trim()) throw new TemplateError('The body is empty.')
    if (format === 'owl') {
      if (d.layoutId) throw new TemplateError('An email built in the builder carries its own frame; it takes no layout.')
      const read = readOwlDoc(d.body)
      if (!read.ok) throw new TemplateError(`The email builder document is broken: ${read.reason}`)
      return { format, layout: null }
    }
    const layout = d.layoutId ? await this.getLayout(d.layoutId) : null
    if (layout && layout.format !== format) throw new TemplateError(`The layout “${layout.name}” is ${layout.format.toUpperCase()}; write the template in ${layout.format.toUpperCase()} too.`)
    return { format, layout }
  }

  async updateTemplate(id: string, d: TemplateDraft): Promise<TemplateRow> {
    const { format, layout } = await this.validateDraft(d)
    return this.deps.store.updateTemplate(id, {
      name: d.name.trim(),
      subject: d.subject,
      format,
      body: d.body,
      textBody: d.textBody?.trim() ? d.textBody : null,
      layoutId: layout?.id ?? null,
      sampleVariables: d.sampleVariables,
      ...(d.description !== undefined ? { description: checkDescription(d.description) } : {}),
      ...(d.tags !== undefined ? { tags: normalizeTemplateTags(d.tags) } : {}),
    })
  }

  /** Sets a template's tags and/or description (Owlery's setTags / prompt), nothing else. */
  async setTemplateMeta(id: string, meta: { tags?: string[]; description?: string | null }): Promise<TemplateRow> {
    await this.getTemplate(id)
    return this.deps.store.updateTemplate(id, {
      ...(meta.tags !== undefined ? { tags: normalizeTemplateTags(meta.tags) } : {}),
      ...(meta.description !== undefined ? { description: checkDescription(meta.description) } : {}),
    })
  }

  async deleteTemplate(id: string): Promise<void> {
    const lists = (await this.deps.confirmationOf?.(id)) ?? []
    if (lists.length > 0) {
      throw new TemplateError(`Still the confirmation mail of ${lists.map((n) => `“${n}”`).join(', ')}: choose another one under the list’s Confirmation mail first.`)
    }
    await this.deps.store.deleteTemplate(id)
  }

  /** The variables a template expects (for the editor, the API page and the assistant). */
  async variablesOf(t: TemplateRow): Promise<{ name: string; required: boolean }[]> {
    if (t.format === 'owl') {
      const read = readOwlDoc(t.body)
      if (!read.ok) throw new TemplateError(`The email builder document of “${t.name}” is broken: ${read.reason}`)
      return templateVariables(t.subject, t.textBody ?? '', ...owlDocTexts(read.doc))
    }
    const layout = t.layoutId ? await this.deps.store.getLayout(t.layoutId) : null
    return templateVariables(t.subject, t.body, t.textBody ?? '', layout?.body ?? '')
  }

  /** The builder's section library (and the base layout new emails sit in), in the brand. */
  async owlLibrary() {
    const { offeredGrounds, owlLibrary } = await import('./owl/library')
    const [brand, own] = await Promise.all([this.deps.brand(), this.brandEmail()])
    return { ...owlLibrary(brand.tokens, own, await this.logo()), grounds: offeredGrounds(brand.tokens, own) }
  }

  /** What a picture of a library section needs beside its HTML: the brand's fonts, its paper, example values. */
  async owlLook(): Promise<{ fontCss: string; font: string; paper: string; values: Record<string, string> }> {
    const [brand, { sections }] = await Promise.all([this.deps.brand(), this.owlLibrary()])
    return {
      fontCss: emailFontCss(brand.fonts ?? [], sections.map((s) => s.html).join('')),
      font: brand.tokens.font,
      paper: brand.tokens.surface,
      values: { ...brandValues(brand), ...OWL_SAMPLE_VARIABLES },
    }
  }

  /**
   * What a new email can start from, each as a whole page to look at: the design system's own email layout first
   * (`brand`), then the studio's layouts.
   */
  async owlLayouts(): Promise<Array<{ key: NewEmailLayout; name: string; use: string; html: string }>> {
    const [{ newOwlDoc }, { emailLayouts }, { composeEmailHtml }] = await Promise.all([import('./owl/library'), import('./owl/sections'), import('./owl/shell')])
    const [brand, own, logo] = await Promise.all([this.deps.brand(), this.brandEmail(), this.logo()])
    const values = { ...brandValues(brand), ...OWL_SAMPLE_VARIABLES }
    const page = (layout: NewEmailLayout) => {
      const doc = newOwlDoc(brand.tokens, own, { layout, logo })
      return withEmailFonts(substitute(composeEmailHtml(doc.shell, doc.sections.map((s) => s.html), { preheader: '' }).html, values, { escape: true }).output, brand.fonts)
    }
    return [
      ...(own && own.start.length > 0 ? [{ key: 'brand' as const, name: m.email_layout_brand(), use: m.email_layout_brand_use(), html: page('brand') }] : []),
      ...emailLayouts().map((l) => ({ key: l.key, name: l.name, use: l.use, html: page(l.key) })),
    ]
  }

  /** A saved template rendered for reading (missing variables and problems shown, not thrown); sample values unless given. */
  async previewSaved(templateId: string, variables?: Record<string, string>) {
    const t = await this.getTemplate(templateId)
    const layout = t.layoutId ? await this.getLayout(t.layoutId) : null
    return renderTemplate({ template: t, layout, variables: variables ?? t.sampleVariables, brand: await this.deps.brand() }, { allowMissing: true })
  }

  /** Renders an unsaved draft for the live preview: missing variables and MJML problems are shown, not thrown. */
  async preview(d: TemplateDraft, variables: Record<string, string>) {
    const { format, layout } = await this.validateDraft({ ...d, name: d.name || 'preview', subject: d.subject || ' ' })
    return renderTemplate(
      { template: { subject: d.subject, format, body: d.body, textBody: d.textBody?.trim() ? d.textBody : null }, layout, variables, brand: await this.deps.brand() },
      { allowMissing: true },
    )
  }

  /** Renders a layout around a stand-in block, for the layout editor's preview. */
  async previewLayout(format: string, body: string) {
    const f = checkLayoutFormat(format)
    if (!hasOneContentSlot(body)) throw new TemplateError('A layout needs exactly one {{ content }} placeholder: that is where each template goes.')
    const sample =
      f === 'mjml'
        ? '<mj-section><mj-column><mj-text font-size="20px" font-weight="700">A template’s content goes here</mj-text><mj-text>Every template that uses this layout appears here, in the content slot.</mj-text></mj-column></mj-section>'
        : '<h2>A template’s content goes here</h2><p>Every template that uses this layout appears here, in the content slot.</p>'
    return renderTemplate(
      { template: { subject: 'Preview', format: f, body: sample, textBody: null }, layout: { format: f, body }, variables: {}, brand: await this.deps.brand() },
      { allowMissing: true },
    )
  }

  /**
   * Links to mail assets made absolute under the company's origin (Owlery's absolutize-email-urls):
   * what leaves the app — a sent mail, an export — must load its images without the app around it.
   */
  private absolute(out: RenderOutput): RenderOutput {
    return withAbsoluteAssets(out, this.deps.origin)
  }

  /** Renders a saved template for sending; refuses missing variables and MJML problems (TemplateRenderError). */
  async render(templateId: string, variables: Record<string, string>, opts: { subject?: string } = {}): Promise<RenderOutput> {
    const saved = await this.getTemplate(templateId)
    const t = opts.subject?.trim() ? { ...saved, subject: opts.subject.trim() } : saved
    const layout = t.layoutId ? await this.getLayout(t.layoutId) : null
    const out = await renderTemplate({ template: t, layout, variables, brand: await this.deps.brand() })
    return this.absolute({ subject: out.subject, html: out.html, text: out.text })
  }

  /**
   * A saved template as a standalone HTML file (Owlery's template export): rendered with its
   * sample values (or `variables`), asset links absolute, ready to open in a browser or hand to
   * another mail tool. Missing variables stay visible as {{name}} and are listed.
   */
  async exportHtml(templateId: string, variables?: Record<string, string>): Promise<{ filename: string; subject: string; html: string; text: string; missing: string[] }> {
    const t = await this.getTemplate(templateId)
    const out = await this.previewSaved(templateId, variables)
    if (!out.html.trim()) throw new TemplateError('The email renders to nothing yet; compose it before exporting.')
    const abs = this.absolute({ subject: out.subject, html: out.html, text: out.text })
    const filename = `${t.name.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'email'}.html`
    return { filename, ...abs, missing: out.missing }
  }

  /**
   * Renders unsaved content (Owlery's /api/to-html): a builder doc (owl), MJML or HTML with its
   * variables, asset links absolute. Missing variables are refused unless `allowMissing`.
   */
  async renderDraft(input: { format: string; body: string; subject?: string; variables: Record<string, string>; allowMissing?: boolean }) {
    const format = checkFormat(input.format)
    if (format === 'owl') {
      const read = readOwlDoc(input.body)
      if (!read.ok) throw new TemplateError(`The email builder document is broken: ${read.reason}`)
    }
    const out = await renderTemplate(
      { template: { subject: input.subject ?? '', format, body: input.body, textBody: null }, layout: null, variables: input.variables, brand: await this.deps.brand() },
      { allowMissing: input.allowMissing === true },
    )
    return { ...this.absolute({ subject: out.subject, html: out.html, text: out.text }), missing: out.missing, problems: out.problems, ...(out.owl ? { issues: out.owl.issues } : {}) }
  }

  /** Send by template id: rendered here, delivered (and logged) by the one send path. */
  async send(input: TemplateSendInput): Promise<SendMailResult> {
    const { templateId, variables, subject, ...rest } = input
    const r = await this.render(templateId, variables, subject ? { subject } : {})
    return this.deps.owlery.send({ ...rest, source: rest.source ?? 'template', templateId, subject: r.subject, html: r.html, text: r.text })
  }

  /**
   * A list's confirmation mail as a builder (owl) email: the new-email starter
   * in the brand, its button leading to {{ confirm_url }} (Owlery's default
   * double-opt-in content: a line, a Confirm button, why they get it).
   */
  async createConfirmationTemplate(name: string, createdBy: string): Promise<TemplateRow> {
    const { newOwlDoc } = await import('./owl/library')
    const doc = newOwlDoc((await this.deps.brand()).tokens)
    const edit = (key: string, from: string, to: string) => {
      const section = doc.sections.find((x) => x.key === key)
      if (!section || !section.html.includes(from)) throw new Error(`The owl starter section "${key}" no longer contains ${JSON.stringify(from)}; update createConfirmationTemplate`)
      section.html = section.html.replace(from, to)
    }
    edit('heading', '>Hello friend<', '>Please confirm your subscription<')
    edit('text', '>Write a short, benefit-focused paragraph here. Keep it to one to three sentences.<', '>Hello {{ firstName | "there" }}, thank you for signing up. Please confirm that you want to receive emails from us.<')
    edit('cta-button', 'href="https://example.com"', 'href="{{ confirm_url }}"')
    edit('cta-button', '>Get started<', '>Confirm<')
    edit('footer-legal', '>You are receiving this email because you signed up for updates.<', '>You are receiving this email because you opted in via our site. If it was not you, ignore it — you will not hear from us again.<')
    return this.deps.store.insertTemplate({
      name: name.trim() || 'Confirmation',
      subject: 'Please confirm your subscription',
      format: 'owl',
      body: serializeOwlDoc(doc),
      textBody: null,
      layoutId: null,
      sampleVariables: { ...OWL_SAMPLE_VARIABLES, confirm_url: 'https://example.com/confirm' },
      createdBy,
    })
  }

  /** The editor's "Send me a test": the saved template with its sample values. */
  async sendTest(templateId: string, to: string): Promise<SendMailResult> {
    const t = await this.getTemplate(templateId)
    return this.send({ templateId, variables: t.sampleVariables, to, source: 'test' })
  }
}

export { TemplateRenderError }
