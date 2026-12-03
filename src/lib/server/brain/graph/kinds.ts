/**
 * The company graph's closed sets (plan/phase-brain-wiki.md W2, Appendix A). One place: the
 * extraction prompt, the strict parser, the schema types and the tools all read these.
 */

export const BRAIN_ENTITY_KINDS = ['person', 'project', 'organisation', 'deal', 'artifact', 'decision', 'commitment', 'product', 'role'] as const
export type BrainEntityKind = (typeof BRAIN_ENTITY_KINDS)[number]

/** What a camera could have observed one entity do to another (observation, never judgment). */
export const BRAIN_ACTIVITY_VERBS = [
  'works_on',
  'leads',
  'owns',
  'member_of',
  'works_at',
  'decided',
  'committed_to',
  'delivered',
  'reviewed',
  'met_with',
  'contacted',
  'part_of',
  'depends_on',
] as const
export type BrainActivityVerb = (typeof BRAIN_ACTIVITY_VERBS)[number]

/** How a mention found its entity (brain_resolution_log.method). */
export const BRAIN_RESOLUTION_METHODS = ['member', 'key', 'alias', 'jev_same', 'new', 'merge'] as const
export type BrainResolutionMethod = (typeof BRAIN_RESOLUTION_METHODS)[number]

export function isBrainEntityKind(value: string): value is BrainEntityKind {
  return (BRAIN_ENTITY_KINDS as readonly string[]).includes(value)
}

export function isBrainActivityVerb(value: string): value is BrainActivityVerb {
  return (BRAIN_ACTIVITY_VERBS as readonly string[]).includes(value)
}

/**
 * The lookup key of a name: NFKC, lower case, punctuation to spaces, whitespace collapsed.
 * Structure only — two spellings that differ by more than this are Jev's question (brain.entity_same).
 */
export function normalizeEntityKey(name: string): string {
  const key = name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}@.+\-_ ]+/gu, ' ')
    .replace(/(^[.\-_ ]+)|([.\-_ ]+$)/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!key) throw new Error(`An entity name has no letters or digits: "${name}"`)
  return key
}
