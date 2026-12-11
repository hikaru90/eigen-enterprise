import { brainEntitySame, GRAPH_EXTRACTION_DECISION_KINDS } from '$lib/server/brain/graph/decision-kinds'
import { brainEntityDuplicate } from '$lib/server/brain/graph/dedupe-kind'
import { WIKI_DECISION_KINDS } from '$lib/server/brain/wiki/decision-kinds'
import { decisionKindCatalog, defineDecisionKind } from '$lib/server/decisions/kind'
import { memoryThoughtCategory } from '$lib/server/ontology/thought-category-kind'
import { BRAND_DECISION_KINDS } from './brand/decision-kinds'
import { CALENDAR_DECISION_KINDS } from './calendar/decision-kinds'
import { CALLS_DECISION_SPECS } from './calls/decision-kinds'
import { coworkerEventMine } from './coworkers/decision-kinds'
import { driveFolderFit } from './drive/decision-kinds'
import { EMAIL_DECISION_KINDS } from '../src/lib/core-modules/email/decision-kinds'
import { brainMetaLevel } from '../src/lib/core-modules/memory/brain-report'
import { memoryHandoverStatus } from '../src/lib/core-modules/memory/decision-kinds'
import { memoryInputRoute } from '../src/lib/core-modules/memory/input-route'
import { memoryWorthKeeping } from '../src/lib/core-modules/memory/proactive-capture'
import { TRACE_VALUE_DEF } from './traces/decision-kinds'
import { websitePageAudience } from './website/decision-kinds'

/**
 * Every declared decision kind (plan/phase-company-brain.md §5, CB2). A module declares its
 * kinds next to its code (`modules/<id>/decision-kinds.ts`, defineDecisionKind) and lists them
 * here — the composition root, like modules/index.ts, so no module imports another. The
 * catalog fails at load when two kinds share an id. decisions.kinds reads it; a question in
 * Needs you is answered from its kind's closed set.
 */
/** traces is on the SDK: it ships its kind as a plain spec (contracts/sdk/official/decisions.ts), made a kind here. */
export const tracesTraceValue = defineDecisionKind(TRACE_VALUE_DEF)

/** calls is on the SDK: its kinds are plain specs too. */
const CALLS_DECISION_KINDS = CALLS_DECISION_SPECS.map((spec) => defineDecisionKind(spec))

export const DECISION_KINDS = decisionKindCatalog([websitePageAudience, coworkerEventMine, memoryHandoverStatus, memoryInputRoute, memoryThoughtCategory, tracesTraceValue, driveFolderFit, memoryWorthKeeping, brainMetaLevel, brainEntitySame, ...GRAPH_EXTRACTION_DECISION_KINDS, brainEntityDuplicate, ...WIKI_DECISION_KINDS, ...CALENDAR_DECISION_KINDS, ...CALLS_DECISION_KINDS, ...EMAIL_DECISION_KINDS, ...BRAND_DECISION_KINDS])
