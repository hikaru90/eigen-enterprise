import { brainEntitySame, GRAPH_EXTRACTION_DECISION_KINDS } from '$lib/server/brain/graph/decision-kinds'
import { browserStepCommits } from '../src/lib/core-modules/orchestrator/browser/step'
import { DATE_DECISION_KINDS } from '../src/lib/server/dates/decision-kinds'
import { brainEntityDuplicate } from '$lib/server/brain/graph/dedupe-kind'
import { WIKI_DECISION_KINDS } from '$lib/server/brain/wiki/decision-kinds'
import { decisionKindCatalog, defineDecisionKind, type DecisionKind, type DecisionKindDef } from '$lib/server/decisions/kind'
import { memoryThoughtEditIntent } from '$lib/server/capture/thought-edit-intent'
import { memoryThoughtCategory } from '$lib/server/ontology/thought-category-kind'
import type { DecisionKindSpecFull } from '../contracts/sdk/official'
import { BRAND_DECISION_KINDS } from './locked-decision-kinds/brand'
import { isAiTaskId } from '$lib/ai-usage/tasks'
import { INVOICE_DECISION_KINDS } from './locked-decision-kinds/business-ledger'
import { CALENDAR_DECISION_KINDS } from './locked-decision-kinds/calendar'
import { CALLS_DECISION_SPECS } from './locked-decision-kinds/calls'
import { COWORKER_EVENT_MINE_DEF, COWORKER_EVENT_TELL_DEF, COWORKER_PROCEDURE_CLEAN_DEF, COWORKER_PROCEDURE_SAME_DEF, COWORKER_PROCEDURE_WORTH_DEF, COWORKER_REPLY_DUE_DEF } from './locked-decision-kinds/coworkers'
import { driveFolderFit } from './locked-decision-kinds/drive'
import { SEARCH_CONSOLE_DECISION_KINDS } from './locked-decision-kinds/search-console'
import { MESSAGE_AREA as SUPPORT_MESSAGE_AREA_DEF, SUPPORT_DECISION_KINDS } from './locked-decision-kinds/support'
import { EMAIL_DECISION_KINDS } from '../src/lib/core-modules/email/decision-kinds'
import { brainMetaLevel } from '../src/lib/core-modules/memory/brain-report'
import { memoryInputRoute } from '../src/lib/core-modules/memory/input-route'
import { memoryWorthKeeping } from '../src/lib/core-modules/memory/proactive-capture'
import { assistantSkillApplies } from '../src/lib/core-modules/assistant/skill-applies'
import { memorySaidByPerson } from '../src/lib/core-modules/memory/said-by-person'
import { TRACE_VALUE_DEF } from './locked-decision-kinds/traces'
import { websitePageAudience as WEBSITE_PAGE_AUDIENCE_DEF } from './locked-decision-kinds/website'

/**
 * Every declared decision kind (plan/phase-company-brain.md §5, CB2). A module declares its
 * kinds next to its code (`decision-kinds.ts`, defineDecisionKind; a module in its own repo through its copy in
 * `modules/locked-decision-kinds/`) and lists them
 * here — the composition root, like modules/index.ts, so no module imports another. The
 * catalog fails at load when two kinds share an id. decisions.kinds reads it; a question in
 * Needs you is answered from its kind's closed set.
 */
/** traces is on the SDK: it ships its kind as a plain spec (contracts/sdk/official/decisions.ts), made a kind here. */
export const tracesTraceValue = defineDecisionKind(TRACE_VALUE_DEF)
/** website is on the SDK too: its page-audience kind is a plain spec, made a kind by the shared sdkKind. */
export const websitePageAudience = sdkKind(WEBSITE_PAGE_AUDIENCE_DEF)
/** co-workers is on the SDK: its kind is a plain spec, made a kind by the shared sdkKind. */
export const coworkerEventMine = sdkKind(COWORKER_EVENT_MINE_DEF as unknown as DecisionKindSpecFull<unknown, string>)
/** co-workers: does a person's message to a co-worker call for its reply (wish 7232634b). */
export const coworkerEventTell = sdkKind(COWORKER_EVENT_TELL_DEF as unknown as DecisionKindSpecFull<unknown, string>)
export const coworkerProcedureClean = sdkKind(COWORKER_PROCEDURE_CLEAN_DEF as unknown as DecisionKindSpecFull<unknown, string>)
export const coworkerProcedureSame = sdkKind(COWORKER_PROCEDURE_SAME_DEF as unknown as DecisionKindSpecFull<unknown, string>)
export const coworkerProcedureWorth = sdkKind(COWORKER_PROCEDURE_WORTH_DEF as unknown as DecisionKindSpecFull<unknown, string>)
export const coworkerReplyDue = sdkKind(COWORKER_REPLY_DUE_DEF as unknown as DecisionKindSpecFull<unknown, string>)

/**
 * calendar, brand, website, calls and co-workers are on the SDK: their kinds are plain specs (DecisionKindSpecFull) naming their
 * AI-usage task by id; a task the core does not list fails at load, as defineDecisionKind does for the rest.
 */
function sdkKind<I, C extends string>(spec: DecisionKindSpecFull<I, C>): DecisionKind<I, C> {
  const { task, ...rest } = spec
  if (task !== undefined && !isAiTaskId(task)) throw new Error(`Decision kind ${spec.id}: task "${task}" is not an AI-usage task (src/lib/ai-usage/tasks.ts)`)
  return defineDecisionKind({ ...rest, ...(task !== undefined ? { task } : {}) } as DecisionKindDef<I, C>)
}

export const CALENDAR_KINDS = CALENDAR_DECISION_KINDS.map((spec) => sdkKind(spec as unknown as DecisionKindSpecFull<unknown, string>))
const CALLS_KINDS = CALLS_DECISION_SPECS.map((spec) => sdkKind(spec as unknown as DecisionKindSpecFull<unknown, string>))
/** drive is on the SDK: its kind is a plain spec too (its copy: modules/locked-decision-kinds/drive.ts). */
export const DRIVE_FOLDER_FIT = sdkKind(driveFolderFit as unknown as DecisionKindSpecFull<unknown, string>)
const BRAND_KINDS = BRAND_DECISION_KINDS.map((spec) => sdkKind(spec as unknown as DecisionKindSpecFull<unknown, string>))
/** search-console (SEO) is on the SDK: suggest_subpages' and keyword_plan's kinds (copy: modules/locked-decision-kinds/search-console.ts). */
export const SEARCH_CONSOLE_KINDS = SEARCH_CONSOLE_DECISION_KINDS.map((spec) => sdkKind(spec as unknown as DecisionKindSpecFull<unknown, string>))
/**
 * support is on the SDK (plan/phase-support.md): its constant kinds, and message_area, whose choices are
 * the company's support areas offered with each call (DecisionKindSpecOffered → the kind's `offer`).
 */
export const SUPPORT_KINDS = SUPPORT_DECISION_KINDS.map((spec) => sdkKind(spec as unknown as DecisionKindSpecFull<unknown, string>))
export const supportMessageArea = sdkKind(SUPPORT_MESSAGE_AREA_DEF as unknown as DecisionKindSpecFull<unknown, string>)
/** The Business ledger: what Clef proposes on invoices (copy: modules/locked-decision-kinds/business-ledger.ts). */
export const INVOICE_KINDS = INVOICE_DECISION_KINDS.map((spec) => sdkKind(spec as unknown as DecisionKindSpecFull<unknown, string>))

export const DECISION_KINDS = decisionKindCatalog([websitePageAudience, coworkerEventMine, coworkerEventTell, coworkerProcedureClean, coworkerProcedureSame, coworkerProcedureWorth, coworkerReplyDue, memoryInputRoute, memoryThoughtCategory, memoryThoughtEditIntent, tracesTraceValue, DRIVE_FOLDER_FIT, memoryWorthKeeping, memorySaidByPerson, assistantSkillApplies, brainMetaLevel, brainEntitySame, ...GRAPH_EXTRACTION_DECISION_KINDS, brainEntityDuplicate, ...WIKI_DECISION_KINDS, ...CALENDAR_KINDS, ...CALLS_KINDS, ...EMAIL_DECISION_KINDS, ...BRAND_KINDS, ...SEARCH_CONSOLE_KINDS, ...SUPPORT_KINDS, supportMessageArea, ...INVOICE_KINDS, ...DATE_DECISION_KINDS, browserStepCommits])
