/**
 * The interaction ledger's shapes and its door (plan/phase-crm.md §3.1). The report schema, the
 * address rule and the read shapes are the SDK's (contracts/sdk/official/interactions.ts): one
 * definition for the core and every module that reports or reads.
 */
export {
  INTERACTION_DIRECTIONS,
  INTERACTION_KINDS,
  INTERACTION_ROLES,
  INTERACTION_SUMMARY_MAX_KEYS,
  INTERACTION_SUMMARY_MAX_TERMS,
  normalizeInteractionAddress,
  parseInteractionReport,
  type Interaction,
  type InteractionDirection,
  type InteractionKeySummary,
  type InteractionKind,
  type InteractionMemberCount,
  type InteractionPage,
  type InteractionParticipant,
  type InteractionQuery,
  type InteractionReport,
  type InteractionReportOptions,
  type InteractionReportResult,
  type InteractionRole,
  type InteractionsBackfill,
  type InteractionSummary,
  type InteractionSummaryKey,
} from '../../../../contracts/sdk/official/interactions'

export const INTERACTION_BACKFILL_STATUSES = ['pending', 'running', 'done', 'failed'] as const
export type InteractionBackfillStatus = (typeof INTERACTION_BACKFILL_STATUSES)[number]

/** One run of interactions.backfill, as interactions.backfill_status shows it (counts only). */
export type InteractionBackfillRun = {
  id: string
  requestedBy: string
  /** Set: only this member's own sources (they included themselves again); null: the whole company. */
  memberUserId: string | null
  status: InteractionBackfillStatus
  /** Reports sent per module and kind. */
  counts: Record<string, Record<string, number>>
  error: string | null
  createdAt: Date
  startedAt: Date | null
  finishedAt: Date | null
}

/** A `cursor` that is not one `list` gave. */
export class InteractionCursorError extends Error {
  constructor() {
    super('That cursor is not one an interactions page gave; start from the first page.')
    this.name = 'InteractionCursorError'
  }
}
