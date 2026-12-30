import { m } from '$lib/paraglide/messages.js'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { AiTaskId } from '$lib/ai-usage/tasks'
import type { AnyDecisionKind } from '$lib/server/decisions/kind'
import type { ChatMessage } from '$lib/server/llm/llm-client'
import { COMPOSE_FACTS, COMPOSE_KINDS, COMPOSE_LANGUAGES, COMPOSE_NONE, emailComposeKind, emailComposeLanguage, emailComposeSection, emailComposeStated, type ComposeFact, type ComposeSectionInput, type ComposeStatedInput } from '../../decision-kinds'
import { OWL } from '../templates/owl/format'
import { parseFragment, walkElements, type Element } from '../templates/owl/parser'
import { renderOwlMarkupHtml } from '../templates/owl/render-doc'
import { owlIdsIn, remintFragmentIds } from '../templates/owl/section-library'
import { slotsFromFragment } from '../templates/owl/slots'
import { htmlToText } from '../templates/render'
import { UNSUBSCRIBE_VARIABLES } from '../templates/variables'
import {
  applyComponentPiEdit,
  applySectionPiEdit,
  extractComponentPiFragment,
  extractSectionPiFragment,
  mergeEditedHtmlIntoOwlDoc,
  withWordsWritten,
  type ComponentPiScope,
} from '../templates/owl/studio-server'
import { newSectionId, type OwlDoc } from '../templates/owl/studio'
import { mailAssetPath, relativizeMailAssetUrls } from './asset-urls'
import { hasHeadline, isFooterSection, optionalParts, ownSections, planEmail, type ComposeSection } from './compose-plan'
import { EMAIL_FORMATTING_RULES } from './email-formatting-rules'

/**
 * The builder's AI (Owlery's owl-ai, owl-ai-compose and owl-pi-edit, on eigenEnterprise's
 * gateway): write the copy of an email's sections, compose a whole email from a description,
 * edit an element, a section or the whole email by instruction — streamed to the studio, and the
 * same for the agent and the CLI (tools). The engines are split by the shape of each step
 * (AGENTS.md): what kind of email it is and what the request states are closed questions (the
 * decision model, kinds email.compose_*), from which compose-plan.ts lays out the sections; the words and the HTML are new text (the chat
 * model through llmChatCompletionStream, which only writes). Everything after the model is code:
 * the JSON is parsed and checked against the slots, the HTML is checked and patched back into the
 * doc, nothing the model said is acted on beyond that.
 */

/** A library section as the decision model reads it. */
const catalogLine = (s: ComposeSection): string => {
  const slots = slotsFromFragment(s.html).map((slot) => slot.label ?? slot.name)
  return `${s.name}${s.description ? ` — ${s.description}` : ''}${slots.length ? `; content: ${slots.join(', ')}` : ''}`
}

/** What the studio's feed shows while the AI works (Owlery's stream-feed events). */
export type OwlAiEvent =
  | { type: 'step'; message: string }
  | { type: 'system'; content: string }
  | { type: 'context'; content: string }
  | { type: 'text'; delta: string }

export type OwlAiDesign = {
  notes: string
  tokens: Record<string, string>
  assets: Array<{ id: string; kind: string; name: string }>
  savedSections: Array<{ id: string; name: string; description: string | null; html: string }>
  /** What the company's design system says about its emails; null without one. */
  brand?: { always: string[]; never: string[]; voice: string | null } | null
}

export type OwlAiDeps = {
  /** The chat model, streamed through the gateway (company provider, cost row): the text it wrote. */
  write: (input: {
    userId: string
    messages: ChatMessage[]
    task: AiTaskId
    json?: boolean
    signal?: AbortSignal
    onDelta: (delta: string) => void
  }) => Promise<string>
  /** The decision model (decide(), enforced, logged): the choice key. */
  pick: <I>(kind: AnyDecisionKind, input: I, userId: string) => Promise<string>
  /** The same, many questions of one kind about one text in one call: the choices, in order. */
  pickMany: <I>(kind: AnyDecisionKind, inputs: I[], userId: string) => Promise<string[]>
  /** The company's email design for the prompts. */
  design: () => Promise<OwlAiDesign>
}

export class OwlAiError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'OwlAiError'
  }
}

function aborted(): Error {
  const err = new Error('Stopped')
  err.name = 'AbortError'
  return err
}

/** The text inside one Markdown code fence around the whole answer, else the answer. Structure only. */
export function stripFences(text: string): string {
  const trimmed = text.trim()
  const fenced = trimmed.match(/^```[a-zA-Z]*\s*([\s\S]*?)\s*```$/)
  return fenced ? fenced[1]!.trim() : trimmed
}

/** The brand's rules and voice: they hold over anything else the email is asked to be. */
function brandBlock(brand: OwlAiDesign['brand']): string[] {
  if (!brand) return []
  const list = (title: string, rules: string[]) => (rules.length ? ['', title, ...rules.map((r) => `- ${r}`)] : [])
  return [...list('# The company always', brand.always), ...list('# The company never', brand.never), ...(brand.voice?.trim() ? ['', '# The company’s brand and voice', brand.voice.trim()] : [])]
}

function designBlock(design: OwlAiDesign): string {
  const tokens = Object.entries(design.tokens).map(([k, v]) => `- ${k}: ${v}`).join('\n')
  const logos = design.assets.filter((a) => a.kind === 'logo')
  const images = design.assets.filter((a) => a.kind === 'image')
  const list = (xs: typeof design.assets) => (xs.length ? xs.map((a) => `- ${a.name} → ${mailAssetPath(a.id)}`).join('\n') : '(none)')
  return [
    '# Email design (the brand for email)',
    tokens,
    '',
    '# Design notes',
    design.notes.trim() || '(none written)',
    ...brandBlock(design.brand ?? null),
    '',
    '# Logos (use these exact paths for logo images)',
    list(logos),
    '',
    '# Images in the asset library (use these exact paths)',
    list(images),
  ].join('\n')
}

// ─── copy (owl-ai) ──────────────────────────────────────────────────────────

export type OwlSectionContext = { id: string; label: string; key: string; slots: Array<{ name: string; type: string; label?: string; owlId: string }> }

export function owlSectionContexts(doc: OwlDoc): OwlSectionContext[] {
  return doc.sections.map((s) => ({
    id: s.id,
    label: s.label,
    key: s.key,
    slots: slotsFromFragment(s.html).map((slot) => ({ name: slot.name, type: slot.type, owlId: slot.owlId, ...(slot.label ? { label: slot.label } : {}) })),
  }))
}

/**
 * What each slot is called towards the model, per element id: its name, or `s3.text` (third section) when several
 * sections have a slot of that name, so each gets words of its own.
 */
export function copyKeys(contexts: OwlSectionContext[]): Map<string, string> {
  const uses = new Map<string, number>()
  for (const c of contexts) for (const name of new Set(c.slots.map((s) => s.name))) uses.set(name, (uses.get(name) ?? 0) + 1)
  return new Map(contexts.flatMap((c, i) => c.slots.map((s) => [s.owlId, uses.get(s.name)! > 1 ? `s${i + 1}.${s.name}` : s.name] as [string, string])))
}

export type OwlCopy = {
  subject?: string
  preheader?: string
  /** Slot (copyKeys) → value. */
  slots: Record<string, string>
  /** Keys or values the model gave that do not fit the email (left out, named here). */
  ignored: string[]
}

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i
const PLACEHOLDER = /^\{\{[^{}]+\}\}$/

/** Why `value` does not fit a slot of `type`; null when it does. */
function slotValueProblem(type: string, value: string, assetPaths: Set<string>): string | null {
  const v = value.trim()
  if (type === 'url') return v === '' || /^https:\/\/\S+$/.test(v) || /^mailto:\S+$/.test(v) || PLACEHOLDER.test(v) ? null : 'not an https link'
  if (type === 'image') return v === '' || assetPaths.has(v) || /^https:\/\/\S+$/.test(v) ? null : 'not an image of the library or an https link'
  if (type === 'color') return HEX.test(v) ? null : 'not a hex colour'
  if (type === 'boolean') return 'a show/hide switch is the person’s'
  return null
}

/**
 * Reads the model's JSON (Owlery's parseScaffoldJson): `{ subject?, preheader?, slots }` (flat
 * slot keys at the top level are read too). Only slots of the email, with values that fit their
 * type, are kept; everything else is listed in `ignored`, never silently applied.
 */
export function parseCopyJson(raw: string, slotTypes: Map<string, string>, assetPaths: Set<string>): OwlCopy {
  const cleaned = stripFences(raw)
  let parsed: unknown
  try {
    parsed = JSON.parse(cleaned)
  } catch {
    const match = cleaned.match(/\{[\s\S]*\}/)
    if (!match) throw new OwlAiError('The AI did not answer with the copy as JSON.')
    try {
      parsed = JSON.parse(match[0])
    } catch {
      throw new OwlAiError('The AI did not answer with the copy as JSON.')
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new OwlAiError('The AI’s copy is not a JSON object.')
  const obj = parsed as Record<string, unknown>
  const slots: Record<string, string> = {}
  const ignored: string[] = []
  const take = (key: string, value: unknown) => {
    if (key in slots) return
    const type = slotTypes.get(key)
    if (type === undefined) return void ignored.push(key)
    if (typeof value !== 'string') return void ignored.push(key)
    const problem = slotValueProblem(type, value, assetPaths)
    if (problem) return void ignored.push(`${key} (${problem})`)
    // No link or picture known: the section keeps its stand-in, which the check before a send names.
    if ((type === 'url' || type === 'image') && !value.trim()) return
    slots[key] = relativizeMailAssetUrls(value)
  }
  if (obj.slots && typeof obj.slots === 'object' && !Array.isArray(obj.slots)) {
    for (const [k, v] of Object.entries(obj.slots as Record<string, unknown>)) take(k, v)
  }
  for (const [k, v] of Object.entries(obj)) if (k !== 'subject' && k !== 'preheader' && k !== 'slots') take(k, v)
  const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined)
  return {
    ...(str(obj.subject, 200) ? { subject: str(obj.subject, 200)! } : {}),
    ...(str(obj.preheader, 200) ? { preheader: str(obj.preheader, 200)! } : {}),
    slots,
    ignored,
  }
}

export function buildCopyMessages(input: {
  templateName: string
  subject: string
  /** What the email is for (the template's description). */
  description?: string
  contexts: OwlSectionContext[]
  target: OwlSectionContext | null
  allowed: Array<{ name: string; type: string; label?: string }>
  prompt: string
  /** Pictures the person gave for this email (asset paths), in their order. */
  pictures?: string[]
  /** Words the email already has around it (its first line, its footer): said again in the email's language. */
  standing?: Array<{ name: string; text: string }>
  /** The language the email is in, by its English name. */
  language?: string
  design: OwlAiDesign
}): ChatMessage[] {
  const keys = copyKeys(input.contexts)
  const system = [
    'You write the copy of a marketing email built from annotated HTML sections: the values of its content slots.',
    'Return ONLY a JSON object (no Markdown fences, no commentary): { "subject"?: string, "preheader"?: string, "slots": { "<slot name>": "<value>" } }.',
    'Rules:',
    '- Use ONLY the slot names listed under Allowed slots; any other key is rejected.',
    '- text slots take Markdown (**bold**, *italic*, [links](https://…), lists); keep paragraphs to 1–3 sentences, one clear call to action. Headlines, titles, labels and buttons are a few plain words without Markdown.',
    input.language
      ? `- Write every word of the email in ${input.language}: subject, preheader and all slots, whatever language the company’s own texts below are in.`
      : '- Write in the language of what the person asks for.',
    '- Every section says something new: never repeat a sentence.',
    '- Only facts from the request, the email and the company’s own notes. Leave out what you do not know; invent no numbers, dates, names, prices or quotes.',
    '- The headline names the one thing the email is about: whoever reads only the headline knows it.',
    '- The company’s rules, voice and brand text say HOW to write. Their examples and claims are not news: never put one into the email unless the request is about it.',
    '- Say a thing in one section only: what a date box, a signature or a list already says is not said again in the running text.',
    '- url slots take an https:// link or stay "" when you do not know it; never invent a domain.',
    '- image slots take one of the asset library paths listed (exactly as written) or stay "".',
    '- color slots take a hex colour from the email design.',
    '- Keep {{ placeholders }} that are already in the email; you may use {{ firstName | "there" }} for a greeting.',
    '- preheader: one short preview sentence (at most 90 characters). subject: optional (at most 60 characters).',
    '- Do not write HTML or CSS. Text, links and paths only.',
  ].join('\n')
  const sections = input.contexts
    .map((c) => `- ${c.label} [${c.key}]: ${c.slots.length ? c.slots.map((s) => `${keys.get(s.owlId)} (${s.type}${s.label ? `: ${s.label}` : ''})`).join(', ') : '(no slots)'}`)
    .join('\n')
  const user = [
    '# Email',
    `Name: ${input.templateName}`,
    `Subject: ${input.subject || '(not set)'}`,
    ...(input.description?.trim() ? [`What it is for: ${input.description.trim()}`] : []),
    '',
    '# Copy for',
    input.target ? `The section “${input.target.label}” only.` : 'The whole email: every section.',
    '',
    '# Sections, top to bottom',
    sections || '(none)',
    '',
    '# Allowed slots',
    input.allowed.map((s) => `${s.name} (${s.type})`).join(', ') || '(none)',
    '',
    designBlock(input.design),
    '',
    '# Email formatting rules (tone and structure)',
    EMAIL_FORMATTING_RULES.trim(),
    '',
    ...(input.pictures?.length ? ['# Pictures for this email (use each once, in this order, in the image slots)', ...input.pictures.map((p) => `- ${p}`), ''] : []),
    ...(input.standing?.length ? ['# Standing words (give exactly these again, translated into the language of the email, nothing added)', ...input.standing.map((s) => `- ${s.name}: ${s.text}`), ''] : []),
    '# What the person asks for',
    input.prompt.trim() || '(nothing more: write good copy for what the email is about)',
  ].join('\n')
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ]
}

/** The company's own name and address are no words to write again. */
const COMPANY_SLOTS: ReadonlySet<string> = new Set(['wordmark', 'address'])

/**
 * The words of a section that stands in every email (the line beside the logo, the footer) that can be said in the
 * email's language. A footer whose unsubscribe link has fixed words keeps all of its words, or it would be half in one
 * language and half in another.
 */
export function standingWords(html: string): Array<{ owlId: string; text: string }> {
  const nodes = parseFragment(html)
  const all = nodes.flatMap((n) => (n.nodeType === 1 ? [n as Element, ...walkElements(n as Element)] : []))
  const isUnsubscribe = (el: Element) => UNSUBSCRIBE_VARIABLES.some((v) => (el.getAttribute('href') ?? '').includes(v))
  const fixed = all.some((el) => isUnsubscribe(el) && !el.hasAttribute(OWL.slot) && ![...walkElements(el)].some((x) => x.hasAttribute(OWL.slot)))
  if (fixed) return []
  const words = slotsFromFragment(html).filter((s) => s.type === 'text' && !COMPANY_SLOTS.has(s.name))
  return words.map((s) => ({ owlId: s.owlId, text: all.find((el) => el.getAttribute(OWL.id) === s.owlId)?.textContent?.trim() ?? '' })).filter((w) => w.text !== '')
}

/** The doc with the copy applied: each slot value set on every matching element of the target sections (per element id). */
export function applyCopyToDoc(doc: OwlDoc, copy: OwlCopy, sectionId?: string): OwlDoc {
  const slotValues = { ...doc.slotValues }
  const contexts = owlSectionContexts(doc)
  const keys = copyKeys(contexts)
  for (const ctx of contexts) {
    if (sectionId && ctx.id !== sectionId) continue
    for (const slot of ctx.slots) {
      const value = copy.slots[keys.get(slot.owlId)!]
      if (value !== undefined) slotValues[slot.owlId] = value
    }
  }
  return { ...doc, slotValues, ...(copy.preheader !== undefined && !sectionId ? { preheader: copy.preheader } : {}) }
}

const subjectIdeas = z.object({
  ideas: z.array(z.object({ subject: z.string().trim().min(1).max(200), preheader: z.string().trim().max(200) })).min(1),
})

/** What the email says, as plain lines (slot values in place). */
function owlDocText(doc: OwlDoc): string {
  return htmlToText(renderOwlMarkupHtml(doc, {}).html)
}

export type OwlAiRun = { userId: string; signal?: AbortSignal; emit?: (e: OwlAiEvent) => void }

export class OwlAi {
  constructor(private readonly deps: OwlAiDeps) {}

  /** Writes the copy of an email's slots (or one section's). Does not save. */
  async writeCopy(
    input: { doc: OwlDoc; templateName: string; subject: string; prompt: string; sectionId?: string; description?: string; pictures?: string[]; /** Sections that stand (logo line, footer): only their words are translated. */ frame?: string[]; language?: string },
    run: OwlAiRun,
  ): Promise<{ copy: OwlCopy; doc: OwlDoc }> {
    const emit = run.emit ?? (() => {})
    if (run.signal?.aborted) throw aborted()
    emit({ type: 'step', message: m.email_ai_step_reading() })
    const contexts = owlSectionContexts(input.doc)
    const target = input.sectionId ? (contexts.find((c) => c.id === input.sectionId) ?? null) : null
    if (input.sectionId && !target) throw new OwlAiError('That section is not in the email (any more).')
    const slotTypes = new Map<string, string>()
    const keys = copyKeys(contexts)
    const frame = new Set(input.frame ?? [])
    const standing = input.doc.sections.filter((s) => frame.has(s.id)).flatMap((s) => standingWords(s.html).map((w) => ({ name: keys.get(w.owlId)!, text: w.text })))
    for (const c of target ? [target] : contexts) if (!frame.has(c.id)) for (const s of c.slots) if (s.type !== 'boolean') slotTypes.set(keys.get(s.owlId)!, s.type)
    for (const w of standing) slotTypes.set(w.name, 'text')
    if (slotTypes.size === 0) throw new OwlAiError(target ? 'This section has no content slots to write.' : 'The email has no content slots to write.')
    const design = await this.deps.design()
    const messages = buildCopyMessages({
      templateName: input.templateName,
      subject: input.subject,
      ...(input.description ? { description: input.description } : {}),
      contexts,
      target,
      allowed: [...slotTypes].map(([name, type]) => ({ name, type })),
      prompt: input.prompt,
      ...(input.pictures?.length ? { pictures: input.pictures } : {}),
      ...(standing.length ? { standing } : {}),
      ...(input.language ? { language: input.language } : {}),
      design,
    })
    emit({ type: 'system', content: messages[0]!.content })
    emit({ type: 'context', content: messages[1]!.content })
    emit({ type: 'step', message: m.email_ai_step_writing_copy() })
    const raw = await this.deps.write({ userId: run.userId, messages, task: 'email.owl_copy', json: true, signal: run.signal, onDelta: (delta) => emit({ type: 'text', delta }) })
    emit({ type: 'step', message: m.email_ai_step_checking() })
    const copy = parseCopyJson(raw, slotTypes, new Set(design.assets.map((a) => mailAssetPath(a.id))))
    // A standing line the model left empty keeps the words it has.
    for (const w of standing) if (!copy.slots[w.name]?.trim()) delete copy.slots[w.name]
    if (copy.ignored.length) emit({ type: 'step', message: m.email_ai_step_left_out({ items: copy.ignored.join(', ') }) })
    return { copy, doc: applyCopyToDoc(input.doc, copy, input.sectionId) }
  }

  /**
   * Composes a whole email from a description: the decision model says what kind of email it is and
   * what the request states, compose-plan.ts lays out the sections for that (the brand's own email
   * layout, else the studio's), then the chat model writes their copy.
   */
  async compose(
    input: {
      description: string
      templateName: string
      subject: string
      shell: string
      library: ComposeSection[]
      /** The brand's own email layout (section keys, top to bottom); empty without one. */
      layout?: string[]
      /** Pictures the person gave for this email (asset paths). */
      pictures?: string[]
    },
    run: OwlAiRun,
  ): Promise<{ doc: OwlDoc; subject?: string; preheader?: string; ignored: string[] }> {
    const emit = run.emit ?? (() => {})
    const description = input.description.trim()
    if (!description) throw new OwlAiError('Describe what the email is for.')
    if (run.signal?.aborted) throw aborted()
    const layout = input.layout ?? []
    emit({ type: 'step', message: m.email_ai_step_picking() })
    const own = ownSections(input.library, layout)
    // One call after the other, the facts together in one: each call holds a database connection while it waits.
    const kind = await this.deps.pick(emailComposeKind, { description }, run.userId)
    const spoken = await this.deps.pick(emailComposeLanguage, { description }, run.userId)
    const language: string | undefined = (COMPOSE_LANGUAGES as Record<string, string>)[spoken]
    const optional = optionalParts(input.library, layout)
    const looked: ComposeStatedInput[] = [
      ...Object.entries(COMPOSE_FACTS).map(([about, what]) => ({ description, about, what })),
      ...optional.map((s) => ({ description, about: s.key, what: `what the part “${s.name}” of the email is for (${s.description || s.name})` })),
    ]
    const answers = await this.deps.pickMany(emailComposeStated, looked, run.userId)
    const stated = new Set(looked.filter((_, i) => answers[i] === 'stated').map((l) => l.about))
    // An address in the request is there to be opened: that needs no judging.
    if (/\bhttps?:\/\/\S/i.test(description)) stated.add('action')
    const ownPick =
      own.length === 0
        ? COMPOSE_NONE
        : await this.deps.pick(emailComposeSection, { description, catalog: Object.fromEntries(own.map((s) => [s.key, catalogLine(s)])) } satisfies ComposeSectionInput, run.userId)
    if (run.signal?.aborted) throw aborted()
    const known = COMPOSE_KINDS.find((k) => k === kind)
    if (!known) throw new OwlAiError(`The decision model answered “${kind}”, which is no kind of email.`)
    const pictures = input.pictures ?? []
    const chosen = planEmail(input.library, layout, {
      kind: known,
      facts: new Set((Object.keys(COMPOSE_FACTS) as ComposeFact[]).filter((f) => stated.has(f))),
      parts: stated,
      own: ownPick === COMPOSE_NONE ? null : ownPick,
      pictures: pictures.length,
    })
    chosen.forEach((s, i) => emit({ type: 'step', message: `${i + 1}. ${s.name}` }))
    const reserved = owlIdsIn(input.shell)
    const doc: OwlDoc = {
      owl: 'v1',
      shell: input.shell,
      sections: chosen.map((s) => ({ id: newSectionId(), key: s.key, label: s.name, html: remintFragmentIds(s.html, reserved) })),
      preheader: '',
      slotValues: {},
    }
    // The logo and the footer are the company's: no picture, name, address or legal line is written anew there.
    const frame = doc.sections.filter((s, i) => (i === 0 && !hasHeadline(s)) || isFooterSection(s)).map((s) => s.id)
    const out = await this.writeCopy({ doc, templateName: input.templateName, subject: input.subject, prompt: description, frame, ...(language ? { language } : {}), ...(pictures.length ? { pictures } : {}) }, run)
    return { doc: out.doc, ...(out.copy.subject ? { subject: out.copy.subject } : {}), ...(out.copy.preheader ? { preheader: out.copy.preheader } : {}), ignored: out.copy.ignored }
  }

  /** Three subject lines, each with its preview text, for what the email says now. Nothing is saved. */
  async subjects(input: { doc: OwlDoc; templateName: string; subject: string; description?: string }, run: OwlAiRun): Promise<Array<{ subject: string; preheader: string }>> {
    const design = await this.deps.design()
    const raw = await this.deps.write({
      userId: run.userId,
      messages: [
        {
          role: 'system',
          content: [
            'You write subject lines for a marketing email that is already written.',
            'Return ONLY a JSON object: { "ideas": [{ "subject": string, "preheader": string }, …] } with exactly three ideas that differ from each other.',
            'subject: at most 50 characters, says what the email says, no clickbait, no emoji, no capitals for effect.',
            'preheader: at most 90 characters, goes on where the subject stops instead of repeating it.',
            'Write in the language of the email. Keep {{ placeholders }} only if the email already has them.',
            ...brandBlock(design.brand ?? null),
          ].join('\n'),
        },
        {
          role: 'user',
          content: [
            `# The email${input.description?.trim() ? `, for: ${input.description.trim()}` : ''}`,
            `Subject now: ${input.subject || '(none)'}`,
            '',
            owlDocText(input.doc),
          ].join('\n'),
        },
      ],
      task: 'email.owl_copy',
      json: true,
      signal: run.signal,
      onDelta: () => {},
    })
    let parsed: unknown
    try {
      parsed = JSON.parse(stripFences(raw))
    } catch {
      throw new OwlAiError('The AI did not answer with subject lines. Try again.')
    }
    const read = subjectIdeas.safeParse(parsed)
    if (!read.success) throw new OwlAiError('The AI did not answer with subject lines. Try again.')
    return read.data.ideas.slice(0, 3)
  }

  // ─── edit by instruction (owl-pi-edit) ────────────────────────────────────

  /**
   * Edits the email by an instruction (Owlery's Pi edit, as a written answer): a section
   * (`sectionId`), one element or its section (`owlId` + `scope`), or the whole email. The model
   * writes the new HTML of exactly that part; it is checked and patched back into the doc. A
   * `sessionId` continues an earlier edit's conversation (follow-ups).
   */
  async edit(
    input: {
      doc: OwlDoc
      instruction: string
      templateName: string
      subject: string
      sectionId?: string
      owlId?: string
      scope?: ComponentPiScope
      sessionId?: string
      description?: string
    },
    run: OwlAiRun,
  ): Promise<{ doc: OwlDoc; sessionId: string; part: 'section' | 'element' | 'email' }> {
    const emit = run.emit ?? (() => {})
    const instruction = input.instruction.trim()
    if (!instruction) throw new OwlAiError('Say what to change.')
    const design = await this.deps.design()
    // The words typed so far stand in the HTML the model changes; kept beside it they would cover what it writes.
    const now = withWordsWritten(input.doc, design.tokens)
    let part: 'section' | 'element' | 'email'
    let html: string
    let apply: (edited: string) => OwlDoc
    let rule: string
    if (input.sectionId) {
      const fragment = extractSectionPiFragment(now, input.sectionId)
      part = 'section'
      html = fragment.html
      apply = (edited) => applySectionPiEdit(now, input.sectionId!, edited)
      rule = SECTION_RULE
    } else if (input.owlId) {
      const fragment = extractComponentPiFragment(now, input.owlId, input.scope ?? 'element')
      part = fragment.scope === 'section' ? 'section' : 'element'
      html = fragment.html
      apply = (edited) => applyComponentPiEdit(now, input.owlId!, fragment.scope, edited)
      rule = fragment.scope === 'section' ? SECTION_RULE : ELEMENT_RULE
    } else {
      part = 'email'
      html = renderOwlMarkupHtml(now, { tokens: design.tokens }).html
      apply = (edited) => mergeEditedHtmlIntoOwlDoc(now, edited)
      rule = EMAIL_RULE
    }
    const session = input.sessionId ? editSessions.get(input.sessionId) : undefined
    if (input.sessionId && !session) throw new OwlAiError('That edit conversation has ended (it is kept for 30 minutes). Start a new edit.')
    const turn: ChatMessage = {
      role: 'user',
      content: [
        `# The ${part === 'email' ? 'whole email (compiled builder HTML)' : part} to edit${session ? ' (as it is now)' : ''}`,
        html,
        '',
        '# Instruction',
        instruction,
      ].join('\n'),
    }
    const system = editSystemPrompt(rule, design, input.templateName, input.subject, input.description)
    const messages: ChatMessage[] = session ? [...session.messages, turn] : [{ role: 'system', content: system }, turn]
    if (!session) emit({ type: 'system', content: system })
    emit({ type: 'context', content: turn.content })
    emit({ type: 'step', message: session ? m.email_ai_step_continuing() : part === 'email' ? m.email_ai_step_editing_email() : part === 'section' ? m.email_ai_step_editing_section() : m.email_ai_step_editing_element() })
    const raw = await this.deps.write({ userId: run.userId, messages, task: 'email.owl_edit', signal: run.signal, onDelta: (delta) => emit({ type: 'text', delta }) })
    const edited = relativizeMailAssetUrls(stripFences(raw))
    if (!looksLikeHtml(edited)) throw new OwlAiError('The AI did not answer with HTML; nothing was changed. Try a more specific instruction.')
    if (htmlEffectivelyUnchanged(html, edited)) throw new OwlAiError('The AI answered without changing anything; nothing was changed. Try a more specific instruction.')
    if (part !== 'email' && !edited.includes(`${OWL.id}=`)) throw new OwlAiError('The AI’s HTML lost the builder’s element ids; nothing was changed. Try again.')
    let doc: OwlDoc
    try {
      doc = apply(edited)
    } catch (err) {
      throw new OwlAiError(`The edited HTML could not be put back into the email: ${err instanceof Error ? err.message : String(err)}`)
    }
    const sessionId = input.sessionId ?? randomUUID()
    keepSession(sessionId, [...messages, { role: 'assistant', content: edited }])
    emit({ type: 'step', message: m.email_ai_step_applied() })
    return { doc, sessionId, part }
  }

  /** Edits a saved section by an instruction (Owlery's design-system Pi edit): its new HTML. */
  async editSection(
    input: { html: string; name: string; description: string | null; instruction: string },
    run: OwlAiRun,
  ): Promise<string> {
    const emit = run.emit ?? (() => {})
    const instruction = input.instruction.trim()
    if (!instruction) throw new OwlAiError('Say what to change.')
    const design = await this.deps.design()
    const system = editSystemPrompt(SECTION_RULE, design, input.name, '')
    const user = [`# The saved section “${input.name}”${input.description ? ` — ${input.description}` : ''}`, input.html, '', '# Instruction', instruction].join('\n')
    emit({ type: 'system', content: system })
    emit({ type: 'context', content: user })
    emit({ type: 'step', message: m.email_ai_step_editing_section() })
    const raw = await this.deps.write({
      userId: run.userId,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      task: 'email.owl_edit',
      signal: run.signal,
      onDelta: (delta) => emit({ type: 'text', delta }),
    })
    const edited = relativizeMailAssetUrls(stripFences(raw))
    if (!looksLikeHtml(edited)) throw new OwlAiError('The AI did not answer with HTML; nothing was changed.')
    if (htmlEffectivelyUnchanged(input.html, edited)) throw new OwlAiError('The AI answered without changing anything; nothing was changed.')
    return edited
  }
}

const SHARED_RULES = [
  'Return ONLY the complete edited HTML of the part you were given — no Markdown fences, no explanation.',
  'Change only what the instruction asks; leave all other markup exactly as it is.',
  'Keep email-safe HTML: tables with role="presentation", inline CSS, <tbody> around every <tr>.',
  'Keep every {{ placeholder }} unless the instruction is about it.',
  'Use colours and fonts from the email design; for images use the asset library paths listed (exactly) or https links.',
]

const EMAIL_RULE =
  'Preserve every data-owl-component and data-owl-role="section" marker on section root elements so the builder can split the email back into sections. Preserve every data-owl-id on elements you keep. Preserve the dark-mode scaffold: the data-owl-light-css style, class="body", gmail-blend-screen/gmail-blend-difference wrappers, owll-* classes and data-ogsc/data-ogsb attributes.'
const ELEMENT_RULE =
  'Preserve the data-owl-id attribute on the root element you edit so the builder can patch it back. Keep all other data-owl-* attributes on it and its descendants, and the dark-mode scaffold (owll-* classes, data-ogsc/data-ogsb).'
const SECTION_RULE =
  'Preserve data-owl-component and data-owl-role="section" on the section root element (one root). Preserve every data-owl-id on elements you keep and the data-owl-slot annotations of the content, plus the dark-mode scaffold (owll-* classes, data-ogsc/data-ogsb).'

function editSystemPrompt(rule: string, design: OwlAiDesign, name: string, subject: string, description?: string): string {
  return [
    'You edit the HTML of a marketing email in a visual email builder (Owl HTML: table-based email HTML with data-owl-* annotations).',
    ...SHARED_RULES,
    rule,
    '',
    `# Email: ${name}${subject ? ` — subject “${subject}”` : ''}`,
    ...(description?.trim() ? [`What it is for: ${description.trim()}`] : []),
    '',
    designBlock(design),
    '',
    '# Saved sections of the company (patterns to follow)',
    design.savedSections.length ? design.savedSections.map((s) => `- ${s.name}${s.description ? ` — ${s.description}` : ''}`).join('\n') : '(none)',
    '',
    EMAIL_FORMATTING_RULES.trim(),
  ].join('\n')
}

/** True when the text is markup (a tag). Structure only. */
export function looksLikeHtml(text: string): boolean {
  const t = text.trim()
  return t.startsWith('<') && /<\/?[a-zA-Z][\w:-]*\b/.test(t)
}

/** True when `after` differs from `before` in whitespace only (the model changed nothing). */
export function htmlEffectivelyUnchanged(before: string, after: string): boolean {
  const norm = (s: string) => s.replace(/\s+/g, ' ').replace(/>\s+</g, '><').trim()
  return norm(before) === norm(after)
}

// ─── edit conversations (follow-ups) ────────────────────────────────────────

const SESSION_TTL_MS = 30 * 60 * 1000
const MAX_SESSIONS = 200
const editSessions = new Map<string, { messages: ChatMessage[]; at: number }>()

function keepSession(id: string, messages: ChatMessage[]): void {
  const now = Date.now()
  for (const [k, v] of editSessions) if (now - v.at > SESSION_TTL_MS) editSessions.delete(k)
  editSessions.delete(id)
  editSessions.set(id, { messages, at: now })
  while (editSessions.size > MAX_SESSIONS) editSessions.delete(editSessions.keys().next().value!)
}

/** Ends an edit conversation (the studio's Close). */
export function endEditSession(id: string): boolean {
  return editSessions.delete(id)
}
