import { z } from 'zod'
import { fact } from '$lib/i18n/stored-fact'
import type { ToolDescriptor } from '$lib/kernel/types'
import { MAIL_ASSET_KINDS } from '$lib/server/db/email-design.schema'
import { EMAIL_MODULE_ID } from '../../manifest'
import type { EmailPlatform } from '../service'
import { EMAIL_TOKEN_NAMES } from '../templates/brand'
import { readOwlDoc } from '../templates/owl/doc-schema'
import type { LibraryGroup } from '../templates/owl/library'
import { serializeOwlDoc } from '../templates/owl/studio'
import type { OwlAi } from './ai'
import type { InferDeps } from './infer'
import { MAX_MAIL_ASSET_BYTES } from './limits'
import type { MailDesignService } from './service'

/**
 * The registry's hands on Marketing mail's design and the builder's AI (UI parity: every button
 * of Marketing mail › Design and of the builder's library, upload and AI panels is one of these;
 * src/lib/kernel/ui-parity.ts). Reads are free; every change waits on the approval gate
 * (EMAIL_PLATFORM_WRITE_TOOLS). The AI tools save their result into the saved email or section
 * (the builder applies the same results to the unsaved email in the browser instead).
 */

export type MailDesignToolDeps = {
  design?: () => MailDesignService
  platform?: () => EmailPlatform
  ai?: () => OwlAi
  library?: () => Promise<{ shell: string; starters: Array<{ key: string; name: string; description: string; html: string; group: LibraryGroup }>; saved: Array<{ key: string; name: string; description: string; html: string }>; layout: string[] }>
  infer?: () => Promise<InferDeps>
}

const ROLES = { roles: ['admin', 'agent'] }

/** Base64 of the largest asset (4/3 of the bytes, rounded up to whole groups). */
const MAX_B64 = Math.ceil(MAX_MAIL_ASSET_BYTES / 3) * 4

export function createMailDesignTools(deps: MailDesignToolDeps = {}): ToolDescriptor[] {
  const design = async (): Promise<MailDesignService> => {
    if (deps.design) return deps.design()
    return (await import('./live')).mailDesign()
  }
  const platform = async (): Promise<EmailPlatform> => {
    if (deps.platform) return deps.platform()
    return (await import('../service')).emailPlatform()
  }
  const ai = async (): Promise<OwlAi> => {
    if (deps.ai) return deps.ai()
    return (await import('./ai-live')).liveOwlAi()
  }
  const library = async () => (deps.library ? deps.library() : (await import('./ai-live')).builderLibrary())
  const inferDeps = async (): Promise<InferDeps> => {
    if (deps.infer) return deps.infer()
    const [{ fetchPublicUrl }, { liveOwlAiDeps }] = await Promise.all([import('$lib/server/web/fetch-page'), import('./ai-live')])
    return { fetchUrl: (url, maxBytes) => fetchPublicUrl(url, { maxBytes }), ai: liveOwlAiDeps, design: await design() }
  }

  /** A saved builder email (format owl) and its doc. */
  const owlTemplate = async (id: string) => {
    const t = await (await platform()).templates.getTemplate(id)
    if (t.format !== 'owl') throw new Error(`“${t.name}” is ${t.format.toUpperCase()}, not a builder email (format owl).`)
    const read = readOwlDoc(t.body)
    if (!read.ok) throw new Error(`The builder document of “${t.name}” is broken: ${read.reason}`)
    const { withElementIds } = await import('../templates/owl/section-library')
    return { t, doc: withElementIds(read.doc) }
  }
  /** Saves a builder email's new doc (and subject), keeping everything else. */
  const saveOwl = async (t: Awaited<ReturnType<typeof owlTemplate>>['t'], doc: Parameters<typeof serializeOwlDoc>[0], subject?: string) =>
    (await platform()).templates.updateTemplate(t.id, {
      name: t.name,
      subject: subject ?? t.subject,
      format: 'owl',
      body: serializeOwlDoc(doc),
      textBody: t.textBody,
      layoutId: null,
      sampleVariables: t.sampleVariables,
    })

  const assetUpload = z
    .object({
      kind: z.enum(MAIL_ASSET_KINDS),
      name: z.string().trim().max(200).optional(),
      filename: z.string().trim().min(1).max(200),
      dataB64: z.string().min(1).max(MAX_B64),
    })
    .strict()
  const assetUpdate = z
    .object({
      id: z.string().min(1).max(100),
      name: z.string().trim().min(1).max(200).optional(),
      file: z.object({ filename: z.string().trim().min(1).max(200), dataB64: z.string().min(1).max(MAX_B64) }).strict().optional(),
    })
    .strict()
  const assetDelete = z.object({ id: z.string().min(1).max(100), force: z.boolean().default(false) }).strict()
  const sectionSave = z
    .object({
      id: z.uuid().optional(),
      name: z.string().trim().min(1).max(120),
      description: z.string().trim().max(500).nullable().optional(),
      html: z.string().min(1).max(200_000).optional(),
    })
    .strict()
  const sectionReapply = z.object({ id: z.uuid(), templateIds: z.array(z.uuid()).max(500).optional() }).strict()
  const tokenName = z.enum(EMAIL_TOKEN_NAMES)
  const designUpdate = z
    .object({
      notes: z.string().max(20_000).optional(),
      tokens: z.partialRecord(tokenName, z.string().trim().min(1).max(200).nullable()).optional(),
    })
    .strict()
  const designAccept = z.object({ tokens: z.array(tokenName).max(EMAIL_TOKEN_NAMES.length), notes: z.boolean() }).strict()
  const designInfer = z.object({ url: z.string().trim().min(3).max(2000) }).strict()
  const composeInput = z
    .object({
      id: z.uuid().optional(),
      name: z.string().trim().min(1).max(200).optional(),
      description: z.string().trim().min(1).max(4000),
      pictures: z.array(z.string().min(1).max(300)).max(20).optional(),
    })
    .strict()
    .refine((v) => v.id || v.name, { message: 'Give the id of a builder email to compose into, or a name for a new one.' })
  const copyInput = z.object({ id: z.uuid(), prompt: z.string().max(4000).default(''), sectionId: z.string().min(1).max(100).optional() }).strict()
  const editInput = z
    .object({
      id: z.uuid(),
      instruction: z.string().trim().min(1).max(4000),
      sectionId: z.string().min(1).max(100).optional(),
      owlId: z.string().min(1).max(100).optional(),
      scope: z.enum(['element', 'section']).optional(),
    })
    .strict()
  const subjectsInput = z.object({ id: z.uuid() }).strict()
  const sendCheckInput = z.object({ id: z.uuid(), listIds: z.array(z.uuid()).max(100).default([]), from: z.string().trim().min(3).max(320).optional() }).strict()
  const setMeta = z
    .object({ id: z.uuid(), tags: z.array(z.string().max(40)).max(20).optional(), description: z.string().max(2000).nullable().optional() })
    .strict()
  const sectionAiEdit = z.object({ id: z.uuid(), instruction: z.string().trim().min(1).max(4000), reapply: z.boolean().default(false) }).strict()
  const exportInput = z.object({ id: z.uuid(), variables: z.record(z.string(), z.string()).optional() }).strict()
  const renderInput = z
    .object({
      format: z.enum(['owl', 'mjml', 'html']),
      body: z.string().min(1).max(2_000_000),
      subject: z.string().max(998).optional(),
      variables: z.record(z.string().max(100), z.string().max(10_000)).default({}),
      allowMissing: z.boolean().default(false),
    })
    .strict()

  const decode = (b64: string) => new Uint8Array(Buffer.from(b64, 'base64'))

  return [
    // ─── assets ──────────────────────────────────────────────────────────────
    {
      name: 'email.asset_list',
      module: EMAIL_MODULE_ID,
      summary:
        'The email asset library (Marketing mail › Design): images, logos and fonts marketing emails link to, each with id, kind, name, file type, size, its stored path (/api/mail/assets/<id>, what an image slot or <img src> takes) and its public URL. Emails load them without sign-in.',
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      permission: ROLES,
      handler: async () => (await design()).listAssets(),
    },
    {
      name: 'email.asset_upload',
      module: EMAIL_MODULE_ID,
      summary: `Add an image, logo or font to the email asset library, as { kind: image|logo|font, name?, filename, dataB64 }: PNG, JPEG, GIF or WebP for images and logos, WOFF2/WOFF/TTF/OTF for fonts, at most ${MAX_MAIL_ASSET_BYTES / 1024 / 1024} MB. The same bytes again give the asset that already has them. Returns its path for an image slot (or <img src>) and its public URL. The file becomes publicly reachable (emails link to it).`,
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: { filename?: string }) => (input.filename === undefined ? fact('activity_email_asset_upload') : fact('activity_email_asset_upload_named', { filename: input.filename })),
      inputSchema: assetUpload,
      permission: ROLES,
      handler: async (ctx, input) => {
        const i = assetUpload.parse(input)
        return (await design()).uploadAsset({ kind: i.kind, ...(i.name ? { name: i.name } : {}), filename: i.filename, bytes: decode(i.dataB64) }, ctx.principal.id)
      },
    },
    {
      name: 'email.asset_update',
      module: EMAIL_MODULE_ID,
      summary:
        'Rename an email asset and/or replace its file ({ id, name?, file?: { filename, dataB64 } }). Its address stays the same, so every email that links to it — sent ones too — shows the new file.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: () => fact('activity_email_asset_update'),
      inputSchema: assetUpdate,
      permission: ROLES,
      handler: async (_ctx, input) => {
        const i = assetUpdate.parse(input)
        return (await design()).updateAsset(i.id, {
          ...(i.name ? { name: i.name } : {}),
          ...(i.file ? { file: { filename: i.file.filename, bytes: decode(i.file.dataB64) } } : {}),
        })
      },
    },
    {
      name: 'email.asset_delete',
      module: EMAIL_MODULE_ID,
      summary:
        'Delete a file from the email asset library and its bytes. Refused while emails or saved sections link to it (it names them) unless force: true — those emails, sent ones included, then show a broken image.',
      auditClass: 'mutate',
      approvalRisk: 'destructive',
      activity: () => fact('activity_email_asset_delete'),
      inputSchema: assetDelete,
      permission: ROLES,
      handler: async (_ctx, input) => {
        const i = assetDelete.parse(input)
        return (await design()).deleteAsset(i.id, i.force)
      },
    },

    // ─── saved sections ──────────────────────────────────────────────────────
    {
      name: 'email.section_list',
      module: EMAIL_MODULE_ID,
      summary:
        'The sections the company saved from the email builder (Marketing mail › Design): id, name, description, the Owl section HTML, its content slots and the emails that took it. They appear in the builder’s library next to the starters (email.template_sections) and the AI composes with them.',
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      permission: ROLES,
      handler: async () => (await design()).listSections(),
    },
    {
      name: 'email.section_save',
      module: EMAIL_MODULE_ID,
      summary:
        'Save a builder section for reuse ({ name, description?, html }: one Owl section — a table root with data-owl-* annotations, as a builder email’s doc.sections[].html), or change a saved one ({ id, name, description?, html? }). Emails that took it change only when it is reapplied (email.section_reapply).',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: { name?: string }) => fact('activity_email_section_save', { name: input.name ?? '' }),
      inputSchema: sectionSave,
      permission: ROLES,
      handler: async (ctx, input) => {
        const i = sectionSave.parse(input)
        return (await design()).saveSection(
          { ...(i.id ? { id: i.id } : {}), name: i.name, ...(i.description !== undefined ? { description: i.description } : {}), ...(i.html !== undefined ? { html: i.html } : {}) },
          ctx.principal.id,
        )
      },
    },
    {
      name: 'email.section_delete',
      module: EMAIL_MODULE_ID,
      summary: 'Remove a saved section from the library. Emails that took it keep their copy of it (it can no longer be reapplied to them).',
      auditClass: 'mutate',
      approvalRisk: 'destructive',
      activity: () => fact('activity_email_section_delete'),
      inputSchema: z.object({ id: z.uuid() }).strict(),
      permission: ROLES,
      handler: async (_ctx, input) => (await design()).deleteSection(z.object({ id: z.uuid() }).strict().parse(input).id),
    },
    {
      name: 'email.section_reapply',
      module: EMAIL_MODULE_ID,
      summary:
        'Put a saved section’s current HTML into every builder email that took it (or only templateIds) and save them; each slot keeps its copy by slot name. Returns the emails changed.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: () => fact('activity_email_section_reapply'),
      inputSchema: sectionReapply,
      permission: ROLES,
      handler: async (_ctx, input) => {
        const i = sectionReapply.parse(input)
        return (await design()).reapplySection(i.id, i.templateIds)
      },
    },
    {
      name: 'email.section_ai_edit',
      module: EMAIL_MODULE_ID,
      summary:
        'Change a saved section by an instruction (the AI rewrites its HTML in the email design, e.g. "restyle it to the design notes" or "make the button full width") and save it; reapply: true also puts it into the emails that took it.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: () => fact('activity_email_section_ai_edit'),
      inputSchema: sectionAiEdit,
      permission: ROLES,
      handler: async (ctx, input) => {
        const i = sectionAiEdit.parse(input)
        const d = await design()
        const s = await d.getSection(i.id)
        const html = await (await ai()).editSection({ html: s.html, name: s.name, description: s.description, instruction: i.instruction }, { userId: ctx.principal.id })
        const saved = await d.saveSection({ id: s.id, name: s.name, description: s.description, html }, ctx.principal.id)
        return { section: saved, ...(i.reapply ? await d.reapplySection(s.id) : {}) }
      },
    },

    // ─── design values ───────────────────────────────────────────────────────
    {
      name: 'email.design_get',
      module: EMAIL_MODULE_ID,
      summary:
        'The email design (Marketing mail › Design): the Brand’s values for email (brandTokens; the Brand module is the source of truth), the email values set on top (emailTokens), what emails render with (tokens), the design notes the builder’s AI follows, and a website proposal waiting for the admin.',
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      permission: ROLES,
      handler: async () => (await design()).design(),
    },
    {
      name: 'email.design_update',
      module: EMAIL_MODULE_ID,
      summary: `Set the design notes and/or email design values on top of the Brand: tokens maps ${EMAIL_TOKEN_NAMES.join(', ')} to a value (hex colour, font stack, Npx radius) or to null to follow the Brand again. Every builder email follows at its next render.`,
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: () => fact('activity_email_design_update'),
      inputSchema: designUpdate,
      permission: ROLES,
      handler: async (ctx, input) => {
        const i = designUpdate.parse(input)
        return (await design()).updateDesign({ ...(i.notes !== undefined ? { notes: i.notes } : {}), ...(i.tokens ? { tokens: i.tokens as Record<string, string | null> } : {}) }, ctx.principal.id)
      },
    },
    {
      name: 'email.design_infer',
      module: EMAIL_MODULE_ID,
      summary:
        'Propose email design values from a website (Owlery’s infer): reads its CSS and markup, the decision model picks which of the site’s colours, fonts and radius play each email role, the AI writes design notes, and the site’s logo and picked fonts go into the asset library. Saves a proposal only — accept with email.design_accept.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: (input: { url?: string }) => (input.url === undefined ? fact('activity_email_design_infer') : fact('activity_email_design_infer_url', { url: input.url })),
      inputSchema: designInfer,
      permission: ROLES,
      handler: async (ctx, input) => {
        const { inferDesignFromSite } = await import('./infer')
        return inferDesignFromSite(designInfer.parse(input).url, { userId: ctx.principal.id }, await inferDeps())
      },
    },
    {
      name: 'email.design_accept',
      module: EMAIL_MODULE_ID,
      summary: 'Accept what you pick from the website proposal: the named tokens become email design values, notes: true replaces the design notes with the proposed ones. Closes the proposal.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: () => fact('activity_email_design_accept'),
      inputSchema: designAccept,
      permission: ROLES,
      handler: async (ctx, input) => (await design()).acceptProposal(designAccept.parse(input), ctx.principal.id),
    },
    {
      name: 'email.design_proposal_dismiss',
      module: EMAIL_MODULE_ID,
      summary: 'Close the website proposal without taking anything from it (files it downloaded stay in the asset library).',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: () => fact('activity_email_design_proposal_dismiss'),
      inputSchema: z.object({}).strict(),
      permission: ROLES,
      handler: async (ctx) => (await design()).dismissProposal(ctx.principal.id),
    },

    // ─── the builder's AI, export, render ────────────────────────────────────
    {
      name: 'email.template_ai_compose',
      module: EMAIL_MODULE_ID,
      summary:
        'Compose a whole builder email from a description: the decision model says what kind of email it is (news, newsletter, invitation, offer, welcome, letter) and what the description states (separate points, a date, a quote, figures, who signs, what to do); from that it gets its sections, in the brand’s own email layout when there is one; the AI writes the copy, subject and preheader. Nothing the description does not state is made up: name the date, the link and the sender when the email needs them. Into an existing builder email (id: its sections are replaced) or a new one (name). pictures: asset paths (email.asset_list) to show in it, in order. Saved; returns the email id and its sections.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: () => fact('activity_email_template_ai_compose'),
      inputSchema: composeInput,
      permission: ROLES,
      handler: async (ctx, input) => {
        const i = composeInput.parse(input)
        const p = await platform()
        const target = i.id
          ? await owlTemplate(i.id)
          : await owlTemplate((await p.templates.createTemplate({ name: i.name!, layoutId: null, format: 'owl', description: i.description }, ctx.principal.id)).id)
        const [lib, { composeLibrary }] = await Promise.all([library(), import('./ai-live')])
        const out = await (await ai()).compose(
          { description: i.description, templateName: target.t.name, subject: target.t.subject, ...composeLibrary(lib), ...(i.pictures ? { pictures: i.pictures } : {}) },
          { userId: ctx.principal.id },
        )
        const doc = { ...out.doc, preheader: out.preheader ?? out.doc.preheader ?? '' }
        const saved = await saveOwl(target.t, doc, out.subject)
        return { id: saved.id, name: saved.name, subject: saved.subject, sections: doc.sections.map((s) => ({ id: s.id, key: s.key, label: s.label })), ignored: out.ignored }
      },
    },
    {
      name: 'email.template_ai_copy',
      module: EMAIL_MODULE_ID,
      summary:
        'Write the copy of a builder email’s content slots (or one section’s: sectionId) with AI, following prompt and the email design; saves it (and a suggested preheader). Returns the slot values written and what was left out.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: () => fact('activity_email_template_ai_copy'),
      inputSchema: copyInput,
      permission: ROLES,
      handler: async (ctx, input) => {
        const i = copyInput.parse(input)
        const { t, doc } = await owlTemplate(i.id)
        const out = await (await ai()).writeCopy(
          { doc, templateName: t.name, subject: t.subject, prompt: i.prompt, ...(t.description ? { description: t.description } : {}), ...(i.sectionId ? { sectionId: i.sectionId } : {}) },
          { userId: ctx.principal.id },
        )
        await saveOwl(t, out.doc)
        return { id: t.id, slots: out.copy.slots, preheader: out.copy.preheader ?? null, suggestedSubject: out.copy.subject ?? null, ignored: out.copy.ignored }
      },
    },
    {
      name: 'email.template_ai_edit',
      module: EMAIL_MODULE_ID,
      summary:
        'Change a builder email by an instruction with AI: one section (sectionId), one element (owlId, scope element) or its section (owlId, scope section), or the whole email (neither). The AI rewrites that part’s HTML in the email design; it is checked, patched in and saved.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: () => fact('activity_email_template_ai_edit'),
      inputSchema: editInput,
      permission: ROLES,
      handler: async (ctx, input) => {
        const i = editInput.parse(input)
        const { t, doc } = await owlTemplate(i.id)
        const out = await (await ai()).edit(
          { doc, instruction: i.instruction, templateName: t.name, subject: t.subject, ...(t.description ? { description: t.description } : {}), ...(i.sectionId ? { sectionId: i.sectionId } : {}), ...(i.owlId ? { owlId: i.owlId } : {}), ...(i.scope ? { scope: i.scope } : {}) },
          { userId: ctx.principal.id },
        )
        await saveOwl(t, out.doc)
        return { id: t.id, part: out.part, sections: out.doc.sections.map((s) => ({ id: s.id, key: s.key, label: s.label })) }
      },
    },
    {
      name: 'email.template_ai_subjects',
      module: EMAIL_MODULE_ID,
      summary: 'Three subject lines, each with a preview text, for what a builder email says (AI, in the company’s voice). Saves nothing: take one with email.template_update.',
      auditClass: 'read',
      inputSchema: subjectsInput,
      permission: ROLES,
      handler: async (ctx, input) => {
        const { t, doc } = await owlTemplate(subjectsInput.parse(input).id)
        return { id: t.id, ideas: await (await ai()).subjects({ doc, templateName: t.name, subject: t.subject, ...(t.description ? { description: t.description } : {}) }, { userId: ctx.principal.id }) }
      },
    },
    {
      name: 'email.template_send_check',
      module: EMAIL_MODULE_ID,
      summary:
        'What a builder email still needs before it goes to lists (id, listIds; from: another sender than the default): how many different people are subscribed on them, the address it goes out from, and each check with its state (ok | warn | stop) — example texts and pictures left in, links without an address, pictures without a description, variables nobody fills, the unsubscribe link, the sender. ready = nothing stops it. Send it with email.campaign_create and email.campaign_schedule.',
      auditClass: 'read',
      inputSchema: sendCheckInput,
      permission: ROLES,
      handler: async (_ctx, input) => {
        const i = sendCheckInput.parse(input)
        const { sendCheck } = await import('../campaigns/send-check')
        return await sendCheck(await platform(), { templateId: i.id, listIds: i.listIds, from: i.from ?? null })
      },
    },
    {
      name: 'email.template_set_meta',
      module: EMAIL_MODULE_ID,
      summary:
        'Set a template’s tags (replacing them; lower case, at most 20) and/or its description (what the email is for — the builder AI’s default brief; null clears it). Nothing else changes.',
      auditClass: 'mutate',
      approvalRisk: 'internal',
      activity: () => fact('activity_email_template_set_meta'),
      inputSchema: setMeta,
      permission: ROLES,
      handler: async (_ctx, input) => {
        const i = setMeta.parse(input)
        const t = await (await platform()).templates.setTemplateMeta(i.id, { ...(i.tags ? { tags: i.tags } : {}), ...(i.description !== undefined ? { description: i.description } : {}) })
        return { id: t.id, tags: t.tags, description: t.description }
      },
    },
    {
      name: 'email.template_export',
      module: EMAIL_MODULE_ID,
      summary:
        'A saved template as one standalone HTML file (Owlery’s export): rendered with its test values (or variables), links to the asset library absolute, ready to open in a browser or hand to another mail tool. Returns filename, subject, html, text and the variables still missing.',
      auditClass: 'read',
      inputSchema: exportInput,
      permission: ROLES,
      handler: async (_ctx, input) => {
        const i = exportInput.parse(input)
        return (await platform()).templates.exportHtml(i.id, i.variables)
      },
    },
    {
      name: 'email.template_render',
      module: EMAIL_MODULE_ID,
      summary:
        'Render unsaved email content to mail HTML (Owlery’s to-html; also POST /api/mail/to-html with an API key): format owl (a builder doc as JSON), mjml or html, its subject and variables. Missing variables are refused unless allowMissing. Nothing is saved or sent.',
      auditClass: 'read',
      inputSchema: renderInput,
      permission: ROLES,
      handler: async (_ctx, input) => {
        const i = renderInput.parse(input)
        return (await platform()).templates.renderDraft({ format: i.format, body: i.body, ...(i.subject !== undefined ? { subject: i.subject } : {}), variables: i.variables, allowMissing: i.allowMissing })
      },
    },
  ]
}
