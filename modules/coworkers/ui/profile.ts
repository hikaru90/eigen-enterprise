import type { AiBilling, AiUsagePeriod } from 'eigen-sdk/official/ui'
import type { CoworkerView } from '../published/ports'

/** What a co-worker's usage line reads of the core's AI usage amounts (settings.ai_usage_overview; it carries more). */
export type AiAmounts = { promptTokens: number; completionTokens: number; costUsd: number; invoicedEur?: number }

/** GET /api/coworkers/[id]/profile (wish 7c6db153): the co-worker, the edit path for owner/admins, its usage (wish acdb941e). */
export type CoworkerProfilePayload = {
  coworker: CoworkerView
  canManage: boolean
  /** Owner and admins only; amounts null = no AI calls in the period. */
  usage: { amounts: AiAmounts | null; billing: AiBilling | null; period: AiUsagePeriod } | null
}
