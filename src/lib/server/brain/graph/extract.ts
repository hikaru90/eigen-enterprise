import type { ChatMessage } from '$lib/server/llm/llm-client'
import { isBrainActivityVerb, isBrainEntityKind, normalizeEntityKey, type BrainActivityVerb, type BrainEntityKind } from './kinds'

/**
 * Entity + relation extraction for the company graph (plan/phase-brain-wiki.md W2, step 4), split by
 * decision shape (AGENTS.md; owner, 2026-12-10: "use decision models where you can and as little LLM
 * as possible"). Per part of the item:
 *
 * 1. Clef — `brain.graph_worth_reading` (yes/no): does the text name anything the graph tracks? Most
 *    chat messages do not, and then no LLM reads them.
 * 2. LLM — lists the names exactly as written (and an email only when written). It writes; it decides
 *    nothing: no kinds, no relations.
 * 3. Clef — `brain.entity_kind` per name (the closed set of kinds, or `none`: a file label, a
 *    placeholder, a generic word), one batch.
 * 4. Clef — `brain.entity_relation` per ordered pair of the part's first MAX_RELATION_ENTITIES
 *    entities (the closed set of verbs, or `none`), one batch.
 *
 * Post-model code only parses and validates: invalid JSON, a missing array or an off-catalog answer
 * throws; zero names is a valid result (EigenMesh contracts 9afd0b1c, 61e406ab). Which existing
 * entity a name is, is never decided here — that is resolution (resolve.ts: structure, then Clef).
 */

export type ExtractedEntity = { name: string; kind: BrainEntityKind; email?: string }
export type ExtractedRelation = { subject: string; verb: BrainActivityVerb; object: string }
export type GraphExtraction = { entities: ExtractedEntity[]; relations: ExtractedRelation[] }

/** A name as the LLM copied it from the text (email only when the text writes one). */
export type ExtractedName = { name: string; email?: string }

/** The item as the graph reads it; `id` and `source` go to the decision log, the text never does. */
export type GraphItemRef = { id: string; source: string; title: string; text: string }
/** One part of an item: every model call of the part reads this text. */
export type GraphPart = { item: GraphItemRef; text: string; index: number; of: number }

export type EntityKindChoice = BrainEntityKind | 'none'
export type RelationChoice = BrainActivityVerb | 'none'

/** The four steps' engines (live.ts: Clef through decisions, the names through the gateway). */
export type GraphReader = {
  worthReading(part: GraphPart): Promise<boolean>
  names(part: GraphPart): Promise<ExtractedName[]>
  /** One answer per name, in order. */
  kinds(part: GraphPart, names: readonly string[]): Promise<EntityKindChoice[]>
  /** One answer per pair, in order. */
  relations(part: GraphPart, pairs: readonly { subject: ExtractedEntity; object: ExtractedEntity }[]): Promise<RelationChoice[]>
}

/**
 * A long item is read in parts (each its own calls) and the extractions merged: one call over a long
 * Drive file came back with no content (2026-12-03), a reasoning model spending its whole output
 * budget before it wrote the JSON. Parts keep each call small.
 */
export const EXTRACT_PART_CHARS = 3000
export const EXTRACT_MAX_PARTS = 4
export const EXTRACT_TEXT_CHARS = EXTRACT_PART_CHARS * EXTRACT_MAX_PARTS
/**
 * The names call's output budget. It was 16384 while the LLM also wrote kinds and relations; a reply
 * that runs out of it is not retried (intake/pass.ts isTransientFailure), so one runaway call costs
 * this at most once.
 */
export const EXTRACT_MAX_TOKENS = 8192
/** Names kept per part (the LLM is told the same). */
export const MAX_NAMES = 16
/** Relations are asked about ordered pairs of this many entities per part (at most 56 questions, 7 Clef calls). */
export const MAX_RELATION_ENTITIES = 8

function stripFences(text: string): string {
  return text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
}

function titleKey(title: string | undefined): string | null {
  return title && /[\p{L}\p{N}]/u.test(title) ? normalizeEntityKey(title) : null
}

/**
 * Strict parse of the names reply. `title` is the item's own title (a file's name): the item is the
 * source, not an entity in it — a name exactly that is dropped. A name given twice is kept once.
 */
export function parseNames(content: string, opts: { title?: string } = {}): ExtractedName[] {
  const self = titleKey(opts.title)
  const parsed = JSON.parse(stripFences(content)) as unknown
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Company graph names output must be a JSON object')
  const raw = (parsed as { names?: unknown }).names
  if (!Array.isArray(raw)) throw new Error('Company graph names output has no names array')
  const out: ExtractedName[] = []
  const seen = new Set<string>()
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') throw new Error('Company graph names: an entry is not an object')
    const { name, email } = entry as { name?: unknown; email?: unknown }
    if (typeof name !== 'string' || !name.trim()) throw new Error('Company graph names: an entry has no name')
    if (!/[\p{L}\p{N}]/u.test(name)) continue
    const key = normalizeEntityKey(name)
    if (key === self || seen.has(key)) continue
    seen.add(key)
    const n: ExtractedName = { name: name.trim() }
    if (typeof email === 'string' && email.trim()) n.email = email.trim().toLowerCase()
    out.push(n)
    if (out.length >= MAX_NAMES) break
  }
  return out
}

/** The text in parts of at most EXTRACT_PART_CHARS, cut at the last paragraph or line break or space when there is one. */
export function extractionParts(text: string): string[] {
  const parts: string[] = []
  let rest = text.trim()
  while (rest && parts.length < EXTRACT_MAX_PARTS) {
    if (rest.length <= EXTRACT_PART_CHARS) {
      parts.push(rest)
      rest = ''
      break
    }
    const window = rest.slice(0, EXTRACT_PART_CHARS)
    const cut = Math.max(window.lastIndexOf('\n\n'), window.lastIndexOf('\n'), window.lastIndexOf(' '))
    const end = cut > EXTRACT_PART_CHARS / 2 ? cut : EXTRACT_PART_CHARS
    parts.push(rest.slice(0, end).trim())
    rest = rest.slice(end).trim()
  }
  if (rest) parts[parts.length - 1] += '\n…(truncated)'
  return parts.length ? parts : ['']
}

/** The names call: the LLM copies names out of the text and writes nothing else. */
export function namesMessages(part: GraphPart): ChatMessage[] {
  const of = part.of > 1 ? ` (part ${part.index + 1} of ${part.of})` : ''
  const prompt = [
    `Title of this item: ${part.item.title}`,
    `Text${of}:`,
    part.text,
    '',
    'List the names this text gives to people, organisations, projects, products, deals, named works (a contract, a report, a plan), decisions, commitments and roles.',
    'Copy each name exactly as written; keep a multi-word name as one name. Add "email" only when the text writes that person\'s email address.',
    'Never list the item\'s own title or file name, file names, attachment labels or template placeholders.',
    `At most ${MAX_NAMES} names. No names: an empty list.`,
    'Return ONLY JSON: {"names":[{"name":"<as written>","email":"<only if written>"}]}',
  ].join('\n')
  return [
    { role: 'system', content: 'You copy names out of a text. Return only valid JSON, no explanation.' },
    { role: 'user', content: prompt },
  ]
}

/** The reply's text; an empty reply throws with what the provider reported (it is not retried). */
export function chatContent(response: unknown): string {
  const choices = (response as { choices?: unknown } | null)?.choices
  if (!Array.isArray(choices) || choices.length === 0) throw new Error('Company graph names: the model returned no choices')
  const choice = choices[0] as { message?: { content?: unknown }; finish_reason?: unknown }
  const content = choice.message?.content
  if (typeof content !== 'string' || !content.trim()) {
    const usage = (response as { usage?: { prompt_tokens?: unknown; completion_tokens?: unknown } }).usage
    throw new Error(
      `Company graph names: the model returned no content (finish_reason=${String(choice.finish_reason ?? 'none')}, prompt_tokens=${String(usage?.prompt_tokens ?? '?')}, completion_tokens=${String(usage?.completion_tokens ?? '?')}, max_tokens=${EXTRACT_MAX_TOKENS})`,
    )
  }
  return content
}

async function readPart(part: GraphPart, reader: GraphReader): Promise<GraphExtraction> {
  if (!(await reader.worthReading(part))) return { entities: [], relations: [] }
  const names = await reader.names(part)
  if (names.length === 0) return { entities: [], relations: [] }
  const kinds = await reader.kinds(
    part,
    names.map((n) => n.name),
  )
  if (kinds.length !== names.length) throw new Error('brain.entity_kind answered a different number of names than asked.')
  const entities: ExtractedEntity[] = []
  const keys = new Set<string>()
  names.forEach((n, i) => {
    const kind = kinds[i]!
    if (kind === 'none') return
    if (!isBrainEntityKind(kind)) throw new Error(`brain.entity_kind: "${String(kind)}" is not a kind`)
    const key = `${kind}:${normalizeEntityKey(n.name)}`
    if (keys.has(key)) return
    keys.add(key)
    entities.push(n.email ? { name: n.name, kind, email: n.email } : { name: n.name, kind })
  })
  const linked = entities.slice(0, MAX_RELATION_ENTITIES)
  const pairs = linked.flatMap((subject, a) => linked.filter((_o, b) => b !== a).map((object) => ({ subject, object })))
  if (pairs.length === 0) return { entities, relations: [] }
  const verbs = await reader.relations(part, pairs)
  if (verbs.length !== pairs.length) throw new Error('brain.entity_relation answered a different number of pairs than asked.')
  const relations: ExtractedRelation[] = []
  pairs.forEach((p, i) => {
    const verb = verbs[i]!
    if (verb === 'none') return
    if (!isBrainActivityVerb(verb)) throw new Error(`brain.entity_relation: "${String(verb)}" is not a verb`)
    relations.push({ subject: p.subject.name, verb, object: p.object.name })
  })
  return { entities, relations }
}

export async function extractCompanyGraph(item: GraphItemRef, reader: GraphReader): Promise<GraphExtraction> {
  const parts = extractionParts(item.text)
  const merged: GraphExtraction = { entities: [], relations: [] }
  const entityKeys = new Set<string>()
  const relationKeys = new Set<string>()
  // A relation names entities by the merged list's spelling (the compiler looks names up exactly).
  const nameByKey = new Map<string, string>()
  for (const [index, text] of parts.entries()) {
    const out = await readPart({ item, text, index, of: parts.length }, reader)
    for (const e of out.entities) {
      const key = `${e.kind}:${normalizeEntityKey(e.name)}`
      if (entityKeys.has(key)) continue
      entityKeys.add(key)
      merged.entities.push(e)
      if (!nameByKey.has(normalizeEntityKey(e.name))) nameByKey.set(normalizeEntityKey(e.name), e.name)
    }
    for (const r of out.relations) {
      const subject = nameByKey.get(normalizeEntityKey(r.subject))!
      const object = nameByKey.get(normalizeEntityKey(r.object))!
      const key = `${subject}|${r.verb}|${object}`
      if (relationKeys.has(key)) continue
      relationKeys.add(key)
      merged.relations.push({ subject, verb: r.verb, object })
    }
  }
  return merged
}
