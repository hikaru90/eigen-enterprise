import type { ChatMessage } from '$lib/server/llm/llm-client'
import { BRAIN_ACTIVITY_VERBS, BRAIN_ENTITY_KINDS, isBrainActivityVerb, isBrainEntityKind, normalizeEntityKey, type BrainActivityVerb, type BrainEntityKind } from './kinds'

/**
 * Entity + relation extraction for the company graph (plan/phase-brain-wiki.md W2, step 4), ported
 * from EigenMesh's contracts: JSON mode for the call (9afd0b1c); zero entities is a valid result
 * while invalid JSON, an off-catalog kind or verb, or a relation naming no extracted entity throws
 * (61e406ab); a mention of a project is not membership (85194953). The model writes the names and
 * the triples; the kinds and verbs it picks are constrained by the prompt to the closed sets in
 * kinds.ts and validated here. Which existing entity a name is, is never the model's call here —
 * that is resolution (resolve.ts: structure first, then Jev).
 */

export type ExtractedEntity = { name: string; kind: BrainEntityKind; email?: string }
export type ExtractedRelation = { subject: string; verb: BrainActivityVerb; object: string }
export type GraphExtraction = { entities: ExtractedEntity[]; relations: ExtractedRelation[] }

export type ExtractChat = (input: {
  userId: string
  messages: ChatMessage[]
  temperature: number
  responseFormat: 'json_object'
  task: 'brain.entity_extraction'
  contentOrigin: 'memory'
}) => Promise<unknown>

export const EXTRACT_TEXT_CHARS = 6000
const MAX_ENTITIES = 16

function stripFences(text: string): string {
  return text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
}

export function parseGraphExtraction(content: string): GraphExtraction {
  const parsed = JSON.parse(stripFences(content)) as unknown
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Company graph extraction output must be a JSON object')
  const obj = parsed as { entities?: unknown; relations?: unknown }
  if (!Array.isArray(obj.entities)) throw new Error('Company graph extraction output has no entities array')
  const relationsRaw = obj.relations === undefined ? [] : obj.relations
  if (!Array.isArray(relationsRaw)) throw new Error('Company graph extraction relations must be an array')

  const entities: ExtractedEntity[] = []
  const byName = new Map<string, ExtractedEntity>()
  for (const raw of obj.entities) {
    if (!raw || typeof raw !== 'object') throw new Error('Company graph extraction: an entity is not an object')
    const { name, kind, email } = raw as { name?: unknown; kind?: unknown; email?: unknown }
    if (typeof name !== 'string' || !name.trim()) throw new Error('Company graph extraction: an entity has no name')
    if (typeof kind !== 'string' || !isBrainEntityKind(kind)) {
      throw new Error(`Company graph extraction: entity kind "${String(kind)}" is not one of ${BRAIN_ENTITY_KINDS.join(', ')}`)
    }
    const key = `${kind}:${normalizeEntityKey(name)}`
    if (byName.has(key)) continue
    const entity: ExtractedEntity = { name: name.trim(), kind }
    if (typeof email === 'string' && email.trim()) entity.email = email.trim().toLowerCase()
    byName.set(key, entity)
    entities.push(entity)
  }
  const names = new Map(entities.map((e) => [normalizeEntityKey(e.name), e.name]))
  const relations: ExtractedRelation[] = []
  const seen = new Set<string>()
  for (const raw of relationsRaw) {
    if (!raw || typeof raw !== 'object') throw new Error('Company graph extraction: a relation is not an object')
    const { subject, verb, object } = raw as { subject?: unknown; verb?: unknown; object?: unknown }
    if (typeof verb !== 'string' || !isBrainActivityVerb(verb)) {
      throw new Error(`Company graph extraction: verb "${String(verb)}" is not one of ${BRAIN_ACTIVITY_VERBS.join(', ')}`)
    }
    const s = typeof subject === 'string' && subject.trim() ? names.get(normalizeEntityKey(subject)) : undefined
    const o = typeof object === 'string' && object.trim() ? names.get(normalizeEntityKey(object)) : undefined
    if (!s || !o) throw new Error(`Company graph extraction: relation "${String(subject)} ${verb} ${String(object)}" names an entity that was not extracted`)
    const key = `${s}|${verb}|${o}`
    if (seen.has(key)) continue
    seen.add(key)
    relations.push({ subject: s, verb, object: o })
  }
  return { entities, relations }
}

function chatContent(response: unknown): string {
  const choices = (response as { choices?: unknown } | null)?.choices
  if (!Array.isArray(choices) || choices.length === 0) throw new Error('Company graph extraction: the model returned no choices')
  const content = (choices[0] as { message?: { content?: unknown } }).message?.content
  if (typeof content !== 'string' || !content.trim()) throw new Error('Company graph extraction: the model returned no content')
  return content
}

export function extractionMessages(input: { title: string; text: string }): ChatMessage[] {
  const text = input.text.length > EXTRACT_TEXT_CHARS ? `${input.text.slice(0, EXTRACT_TEXT_CHARS)}\n…(truncated)` : input.text
  const prompt = [
    `Title: ${input.title}`,
    'Text:',
    text,
    '',
    'Return ONLY JSON with this shape:',
    '{"entities":[{"name":"<as written>","kind":"<kind>","email":"<only if written in the text>"}],',
    ' "relations":[{"subject":"<entity name>","verb":"<verb>","object":"<entity name>"}]}',
    '',
    `kind must be exactly one of: ${BRAIN_ENTITY_KINDS.join(', ')}.`,
    `verb must be exactly one of: ${BRAIN_ACTIVITY_VERBS.join(', ')}.`,
    'Extract the people, projects, organisations, deals, artifacts (documents, files, pages), decisions, commitments, products and roles the text names.',
    'Use person only for human beings; keep multi-word names as one name, spelled as in the text.',
    'A relation states only what the text says happened or holds — what a camera could have observed. Never evaluate anyone.',
    'A mention of a project is not membership: use member_of / works_on only when the text says so.',
    'Every relation subject and object must be a name from your entities list.',
    `Include 0–${MAX_ENTITIES} entities; return empty arrays when the text names nothing worth tracking.`,
  ].join('\n')
  return [
    { role: 'system', content: 'You extract named entities and observed relations for a company knowledge graph. Return only valid JSON.' },
    { role: 'user', content: prompt },
  ]
}

async function liveChat(input: Parameters<ExtractChat>[0]): Promise<unknown> {
  const { llmChatCompletion } = await import('$lib/server/llm/llm-client')
  return llmChatCompletion(input)
}

export async function extractCompanyGraph(
  input: { payerUserId: string; title: string; text: string },
  deps: { chat?: ExtractChat } = {},
): Promise<GraphExtraction> {
  const chat = deps.chat ?? liveChat
  const response = await chat({
    userId: input.payerUserId,
    messages: extractionMessages(input),
    temperature: 0,
    responseFormat: 'json_object',
    task: 'brain.entity_extraction',
    contentOrigin: 'memory',
  })
  return parseGraphExtraction(chatContent(response))
}
