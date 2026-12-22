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

/** How a mention found its entity (brain_resolution_log.method). `identifier`: by an email address an entity is keyed by (identifiers.ts). */
export const BRAIN_RESOLUTION_METHODS = ['member', 'key', 'alias', 'identifier', 'jev_same', 'new', 'merge'] as const
export type BrainResolutionMethod = (typeof BRAIN_RESOLUTION_METHODS)[number]

/**
 * Kinds one real thing can be extracted as (a company name read as its product, a product read as a
 * project). Resolution asks Clef (brain.entity_same) about near candidates of these kinds too; the
 * table is structure, the "same?" stays Clef's. Person and role never mix with anything.
 */
const COMPATIBLE_KIND_GROUPS: ReadonlyArray<readonly BrainEntityKind[]> = [['product', 'organisation', 'project']]

/** The kinds whose entities are resolution candidates for a mention of `kind` (itself first). */
export function compatibleKinds(kind: BrainEntityKind): BrainEntityKind[] {
  const group = COMPATIBLE_KIND_GROUPS.find((g) => g.includes(kind))
  return group ? [kind, ...group.filter((k) => k !== kind)] : [kind]
}

export function isBrainEntityKind(value: string): value is BrainEntityKind {
  return (BRAIN_ENTITY_KINDS as readonly string[]).includes(value)
}

export function isBrainActivityVerb(value: string): value is BrainActivityVerb {
  return (BRAIN_ACTIVITY_VERBS as readonly string[]).includes(value)
}

/**
 * The lookup key of a name: NFKC, lower case, punctuation to spaces, whitespace collapsed.
 * Structure only — two spellings that differ by more than this are Clef's question (brain.entity_same).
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

// Entity identifiers (CRM groundwork, plan/phase-crm.md C0): an organisation keyed by its domain, a
// person by an email address. One source, the SDK's (contracts/sdk/official/brain-intake.ts).
export {
  BRAIN_IDENTIFIER_ENTITY_KIND,
  BRAIN_IDENTIFIER_KINDS,
  isBrainIdentifierKind,
  type BrainIdentifierKind,
} from '../../../../../contracts/sdk/official/brain-intake'
