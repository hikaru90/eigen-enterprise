import { brainEntitySame, GRAPH_EXTRACTION_DECISION_KINDS } from '$lib/server/brain/graph/decision-kinds'
import { brainEntityDuplicate } from '$lib/server/brain/graph/dedupe-kind'
import { WIKI_DECISION_KINDS } from '$lib/server/brain/wiki/decision-kinds'
import { decisionKindCatalog, defineDecisionKind } from '$lib/server/decisions/kind'
import { memoryThoughtCategory } from '$lib/server/ontology/thought-category-kind'
import { BRAND_DECISION_KINDS } from './brand/decision-kinds'
import { isAiTaskId } from '$lib/ai-usage/tasks'
import { CALENDAR_DECISION_KINDS } from './calendar/decision-kinds'
import { CALLS_DECISION_KINDS } from './calls/decision-kinds'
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

/**
 * calendar is on the SDK: its kinds are plain specs (DecisionKindSpecFull) naming their AI-usage task
 * by id; a task the core does not list fails at load, as defineDecisionKind does for the rest.
 */
export const CALENDAR_KINDS = CALENDAR_DECISION_KINDS.map((spec) => kindOfSpec(spec))

/** A plain spec of a module on the SDK made a kind; a task the core does not list fails at load. */
function kindOfSpec(spec: { id: string; task?: string }) {
  const { task, ...rest } = spec as typeof spec & { task?: string }
  if (task !== undefined && !isAiTaskId(task)) throw new Error(`Decision kind ${spec.id}: task "${task}" is not an AI-usage task (src/lib/ai-usage/tasks.ts)`)
  return defineDecisionKind({ ...rest, ...(task !== undefined ? { task } : {}) } as Parameters<typeof defineDecisionKind>[0])
}

/** drive is on the SDK: its kind is a plain spec too (modules/drive/decision-kinds.ts). */
export const DRIVE_FOLDER_FIT = kindOfSpec(driveFolderFit)

export const DECISION_KINDS = decisionKindCatalog([websitePageAudience, coworkerEventMine, memoryHandoverStatus, memoryInputRoute, memoryThoughtCategory, tracesTraceValue, DRIVE_FOLDER_FIT, memoryWorthKeeping, brainMetaLevel, brainEntitySame, ...GRAPH_EXTRACTION_DECISION_KINDS, brainEntityDuplicate, ...WIKI_DECISION_KINDS, ...CALENDAR_KINDS, ...CALLS_DECISION_KINDS, ...EMAIL_DECISION_KINDS, ...BRAND_DECISION_KINDS])
