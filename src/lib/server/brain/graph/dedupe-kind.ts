import type { BrainEntityKind } from './kinds'
import { defineDecisionKind } from '$lib/server/decisions/kind'

/**
 * `brain.entity_duplicate` (round 6 X8, the background dedupe — ./dedupe.ts): are two entities the
 * company graph already holds one real-world person or organisation? A closed-set question, so
 * Clef's (AGENTS.md "decision shape picks the engine"). Only pairs whose names are spellings (or, for
 * organisations, translations) of each other get here; identical names are merged without it (dedupe.ts).
 *
 * ENFORCED, and it asks no one (owner, 2026-12-07: the decision model should figure it out by
 * itself): `same` at or above ENTITY_DUPLICATE_SURE merges, everything else stays apart (dedupe.ts).
 * The kind has no low-confidence question; the log keeps Clef's answer, brain_dedupe_pair what was done.
 *
 * Similar names are often two people ("Christian Schult", "Christian Schulz"), so the question says
 * that being shown together means nothing, and carries what the graph observed about both.
 */

export type EntityDuplicateSide = {
  id: string
  label: string
  aliases: string[]
  member: boolean
  mentions: number
  /** Observed activity, newest first: "Ann works_at Acme". */
  observed: string[]
}

export type EntityDuplicateInput = {
  kind: BrainEntityKind
  a: EntityDuplicateSide
  b: EntityDuplicateSide
  /** Items that name both as two entries. */
  namedTogether: number
  /** Observed activity between the two: "Ann contacted Ben". */
  between: string[]
}

export type EntityDuplicateChoice = 'same' | 'different'

/** At or above this Clef confidence the answer counts; below it the pair is left apart. */
export const ENTITY_DUPLICATE_SURE = 0.9

const KIND_WORD: Partial<Record<BrainEntityKind, string>> = {
  person: 'person',
  organisation: 'organisation',
}
const side = (s: EntityDuplicateSide) => ({
  name: s.label,
  alsoKnownAs: s.aliases.slice(0, 10),
  companyMember: s.member,
  mentionedInItems: s.mentions,
  observed: s.observed,
})

export const brainEntityDuplicate = defineDecisionKind<EntityDuplicateInput, EntityDuplicateChoice>(
  {
    id: 'brain.entity_duplicate',
    module: 'brain',
    title: 'Are these two company-brain entries the same?',
    instructions:
      'The company brain holds two entries of the same kind. A rough name search put them side by side; it often pairs unrelated names, so being shown together is no sign that they are the same. Judge by the names and by what was observed about each entry: do both refer to the same real-world person or organisation, so that they should be one entry?',
    choices: ['same', 'different'],
    criteria: {
      same: 'One real-world person or organisation: one name is a different spelling, a short form, a nickname, the first name, an abbreviation, an email or web address or a translation of the other, and nothing observed contradicts it.',
      different:
        'Two people or two organisations: the names are simply different names (two different first names, two different companies), or they are only similar, or one is a part, a parent or a member of the other, or the entries are observed as two — they act towards each other, or the same items name both and neither name is a form of the other.',
    },
    status: 'enforced',
    lowConfidence: 0,
    state: (i) =>
      JSON.stringify({
        kind: KIND_WORD[i.kind] ?? i.kind,
        first: side(i.a),
        second: side(i.b),
        itemsNamingBoth: i.namedTogether,
        observedBetweenThem: i.between,
      }),
    logInput: (i) => ({ kind: i.kind, a: i.a.id, aLabel: i.a.label, b: i.b.id, bLabel: i.b.label }),
  },
)
