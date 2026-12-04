import type { BrainEntityKind } from './kinds'
import { defineDecisionKind } from '$lib/server/decisions/kind'

/**
 * `brain.entity_duplicate` (round 6 X8, the background dedupe — ./dedupe.ts): are two entities the
 * company graph already holds one real-world person or organisation? A closed-set question, so
 * Jev's (AGENTS.md "decision shape picks the engine"); the pair comes from structure and vectors only.
 *
 * ENFORCED (owner decision 2026-12-04: "a model compares similar people/companies and merges when
 * it's certain; uncertain pairs go to 'waiting for you'"): Jev's `same` at or above the threshold
 * merges, `different` at or above it is remembered; below it — Jev is unsure — the company owner
 * gets a Needs-you question (Merge / Keep apart), answered in Needs you or with brain.dedupe_decide.
 */

export type EntityDuplicateSide = { id: string; label: string; aliases: string[]; member: boolean }

export type EntityDuplicateInput = {
  kind: BrainEntityKind
  a: EntityDuplicateSide
  b: EntityDuplicateSide
  /** Who answers when Jev is unsure (the company owner). */
  askUserId: string
}

export type EntityDuplicateChoice = 'same' | 'different'

/** Below this Jev confidence the pair is "unsure" and goes to the owner. */
export const ENTITY_DUPLICATE_SURE = 0.9

const KIND_WORD: Partial<Record<BrainEntityKind, string>> = {
  person: 'person',
  organisation: 'organisation',
}
const side = (s: EntityDuplicateSide) => ({
  name: s.label,
  alsoKnownAs: s.aliases.slice(0, 10),
  companyMember: s.member,
})

export const brainEntityDuplicate = defineDecisionKind<EntityDuplicateInput, EntityDuplicateChoice>(
  {
    id: 'brain.entity_duplicate',
    module: 'brain',
    title: 'Are these two company-brain entries the same?',
    instructions:
      'The company brain holds two entries of the same kind with similar names. Do both entries refer to the same real-world person or organisation, so that they should be one entry?',
    choices: ['same', 'different'],
    criteria: {
      same: 'One real-world person or organisation: a different spelling, a short form, a nickname, a first name, an email address or a translation of the other name, and nothing about the two entries contradicts it.',
      different:
        'Two different people or organisations that only have similar names, or something about the entries shows they are not the same.',
    },
    status: 'enforced',
    lowConfidence: ENTITY_DUPLICATE_SURE,
    state: (i) =>
      JSON.stringify({ kind: KIND_WORD[i.kind] ?? i.kind, first: side(i.a), second: side(i.b) }),
    logInput: (i) => ({ kind: i.kind, a: i.a.id, aLabel: i.a.label, b: i.b.id, bLabel: i.b.label }),
    ask: {
      who: (i) => i.askUserId,
      question: (i) =>
        `Company brain: are “${i.a.label}” and “${i.b.label}” the same ${KIND_WORD[i.kind] ?? i.kind}?`,
      labels: { same: 'Merge them', different: 'Keep apart' },
    },
  },
)
