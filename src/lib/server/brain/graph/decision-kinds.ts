import type { BrainEntityKind } from './kinds'
import { defineDecisionKind } from '$lib/server/decisions/kind'

/**
 * `brain.entity_same` (plan/phase-brain-wiki.md W2, step 3): is a name found in a company item the
 * same real-world thing as an existing company-graph entity that is close to it? A closed-set
 * question, so Jev's (AGENTS.md "decision shape picks the engine"). Asked once per near candidate
 * (resolve.ts); when Jev answers `different` for every candidate the name becomes a new entity —
 * so "new" is the outcome of all-different, not a third choice of one pairwise question.
 * Shadow (not yet reviewed), and still the compiler acts on Jev's observed answer: the company graph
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
