import type { EntityKindChoice, ExtractedEntity, GraphPart, RelationChoice } from './extract'
import { BRAIN_ACTIVITY_VERBS, BRAIN_ENTITY_KINDS, type BrainEntityKind } from './kinds'
import { defineDecisionKind } from '$lib/server/decisions/kind'

/**
 * `brain.entity_same` (plan/phase-brain-wiki.md W2, step 3): is a name found in a company item the
 * same real-world thing as an existing company-graph entity that is close to it? A closed-set
 * question, so Clef's (AGENTS.md "decision shape picks the engine"). Asked once per near candidate
 * (resolve.ts); when Clef answers `different` for every candidate the name becomes a new entity —
 * so "new" is the outcome of all-different, not a third choice of one pairwise question.
 * Shadow (not yet reviewed), and still the compiler acts on Clef's observed answer: the company graph
 * is itself in shadow — no production turn reads it until W6 (plan/phase-brain-wiki.md) decides.
 */

export type EntitySameInput = {
  mention: { name: string; kind: BrainEntityKind; context: string }
  candidate: { id: string; label: string; kind: BrainEntityKind; aliases: string[] }
}

export const ENTITY_SAME_CONTEXT_CHARS = 600

export const brainEntitySame = defineDecisionKind<EntitySameInput, 'same' | 'different'>({
  id: 'brain.entity_same',
  module: 'brain',
  title: 'Is this name the same thing as a known company entity?',
  instructions:
    'A company document names something. The company graph already knows an entity with a similar name — of the same kind, of a related kind (a company and its product or project can be read as either), or a company member when the name is a person. Do the name in the document and the known entity refer to the same real-world person, project, organisation, deal, artifact, decision, commitment, product or role?',
  choices: ['same', 'different'],
  criteria: {
    same: 'The same real-world thing: a different spelling, a short form, an abbreviation, a nickname, a first name or a translation of the known entity’s name, or the same thing read as a related kind, and nothing in the context contradicts it.',
    different: 'A different thing that only has a similar name, or the context shows it is something else.',
  },
  status: 'shadow',
  lowConfidence: 0,
  state: (input) =>
    JSON.stringify({
      name: input.mention.name,
      kind: input.mention.kind,
      context: input.mention.context.slice(0, ENTITY_SAME_CONTEXT_CHARS),
      knownEntity: { label: input.candidate.label, kind: input.candidate.kind, alsoKnownAs: input.candidate.aliases.slice(0, 10) },
    }),
  // The log keeps the candidate and the kind, never the item's text or the name found in it.
  logInput: (input) => ({ candidateId: input.candidate.id, kind: input.mention.kind }),
})

// ─── extraction (owner, 2026-12-10: Clef decides, the LLM only copies names out) ──
//
// Shadow, and still acted on (like brain.entity_same above): no production turn reads the company
// graph yet. Every kind reads one part of the item (extract.ts GraphPart); the log keeps the item id,
// its source and the part, never its text or a name found in it.

const partState = (p: GraphPart) => JSON.stringify({ source: p.item.source, title: p.item.title, text: p.text })
const partLog = (p: GraphPart) => ({ item: p.item.id, source: p.item.source, part: p.index })

export const brainGraphWorthReading = defineDecisionKind<GraphPart, 'yes' | 'no'>({
  id: 'brain.graph_worth_reading',
  module: 'brain',
  title: 'Does this text name anything the company graph tracks?',
  instructions:
    'A company source came in (a chat message, a document, a project). The company graph tracks named people, organisations, projects, products, deals, named works (a contract, a report, a plan), decisions, commitments and roles. Does this text name at least one of them?',
  choices: ['yes', 'no'],
  criteria: {
    yes: 'The text names a specific person, organisation, project, product, deal, named work, decision, commitment or role (by its name, not only "the client" or "the project").',
    no: 'The text names none: a greeting, a thanks, a short reaction, a question or remark without a name, or only generic words.',
  },
  status: 'shadow',
  lowConfidence: 0,
  state: partState,
  logInput: partLog,
})

export type EntityKindInput = { part: GraphPart; name: string }

const KIND_CRITERIA: Record<EntityKindChoice, string> = {
  person: 'A human being, named.',
  project: 'A piece of work with a goal the company or someone runs (an initiative, a campaign, an internal project).',
  organisation: 'A company, institution, authority, team or association.',
  deal: 'A sale, contract negotiation, offer or purchase between parties.',
  artifact: 'A named work people refer to: a contract, a report, a plan, a design, a presentation.',
  decision: 'A choice that was made or is to be made, named as such.',
  commitment: 'A promise or obligation someone took on (a deadline, a deliverable promised).',
  product: 'A product or service offered or used.',
  role: 'A position or function (CEO, project lead, accountant), not the person holding it.',
  none: 'Not something to track: a file name, an attachment label, a template placeholder, a generic word, a place or a date.',
}

export const brainEntityKind = defineDecisionKind<EntityKindInput, EntityKindChoice>({
  id: 'brain.entity_kind',
  module: 'brain',
  title: 'What kind of thing is this name?',
  instructions: 'The text below names something. What kind of thing is the name, read in this text?',
  choices: [...BRAIN_ENTITY_KINDS, 'none'],
  criteria: KIND_CRITERIA,
  status: 'shadow',
  lowConfidence: 0,
  state: (i) => partState(i.part) + i.name,
  batch: {
    state: (i) => partState(i.part),
    question: (i) => `The name: "${i.name}"`,
  },
  logInput: (i) => partLog(i.part),
})

export type EntityRelationInput = { part: GraphPart; subject: ExtractedEntity; object: ExtractedEntity }

const VERB_CRITERIA: Record<RelationChoice, string> = {
  works_on: 'The subject works on the object (a project, product, deal or work), as the text says.',
  leads: 'The subject leads or manages the object.',
  owns: 'The subject owns or is responsible for the object.',
  member_of: 'The subject is a member of the object (a team, an organisation, a project), as the text says — a mention is not membership.',
  works_at: 'The subject is employed at or works for the object (an organisation).',
  decided: 'The subject made the object (a decision) or decided about it.',
  committed_to: 'The subject promised or took on the object.',
  delivered: 'The subject delivered, finished or handed over the object.',
  reviewed: 'The subject reviewed, checked or approved the object.',
  met_with: 'The subject met the object (a person or organisation).',
  contacted: 'The subject wrote to, called or contacted the object.',
  part_of: 'The subject is a part of the object (a sub-project, a component, a department).',
  depends_on: 'The subject depends on or needs the object.',
  none: 'The text says nothing of this kind between them, or only names both.',
}

export const brainEntityRelation = defineDecisionKind<EntityRelationInput, RelationChoice>({
  id: 'brain.entity_relation',
  module: 'brain',
  title: 'What does the text say one named thing did to another?',
  instructions:
    'The text below names two things. What does the text say the first did to, or how it stands to, the second? Only what the text states happened or holds — what a camera could have observed. Never an evaluation of anyone.',
  choices: [...BRAIN_ACTIVITY_VERBS, 'none'],
  criteria: VERB_CRITERIA,
  status: 'shadow',
  lowConfidence: 0,
  state: (i) => partState(i.part) + i.subject.name + i.object.name,
  batch: {
    state: (i) => partState(i.part),
    question: (i) => `First: "${i.subject.name}" (${i.subject.kind}). Second: "${i.object.name}" (${i.object.kind}).`,
  },
  logInput: (i) => ({ ...partLog(i.part), subjectKind: i.subject.kind, objectKind: i.object.kind }),
})

export const GRAPH_EXTRACTION_DECISION_KINDS = [brainGraphWorthReading, brainEntityKind, brainEntityRelation] as const
