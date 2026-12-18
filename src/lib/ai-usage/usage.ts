import { z } from 'zod'
import type { MyAiUsageOutput } from '$lib/kernel/member-ai-cap-tools'
import { formatAiEur } from './billing'
import type { AiUsageOverview } from './overview'
import { formatAiUsd, formatTokens } from './format'
import { m } from '$lib/paraglide/messages.js'

export { formatAiUsd, formatTokens } from './format'

/**
 * AI budget transparency (proposal 30a8d920): what one assistant reply cost, and a person's
 * usage today against the company's daily cap per member. Client-safe; the amounts are the
 * gateway's own cost log (activity_call_log, USD — the currency the cap and the log use).
 * Observation only: amounts and counts, never an evaluation of the person.
 */

/**
 * One part of a reply's cost (owner, 2026-12-14: a cost shown must disclose its tools and include
 * the background work): the model's own answer turns, one tool the agent ran, or one task of the
 * background work the reply set off (enrichment, title, re-index …). `key` is the tool name
 * (kind `tool`) or the AiTaskId (kinds `answer`, `background`).
 */
export const replyCostPartSchema = z.object({
  kind: z.enum(['answer', 'tool', 'background']),
  key: z.string().min(1),
  /** USD the gateway logged for the part's calls (activity_call_log.total_cost_usd). */
  costUsd: z.number().nonnegative(),
  /** Hosted with eigenInference only: what the company is invoiced for them (same as the AI usage overview). */
  invoicedEur: z.number().nonnegative().optional(),
  calls: z.number().int().nonnegative(),
})
export type ReplyCostPart = z.infer<typeof replyCostPartSchema>

/**
 * What one reply cost: every model call its trace caused — its turns, its tools and the
 * background work it set off. Replies saved before 0280 hold only {costUsd, tokens, modelCalls}.
 */
export const replyCostSchema = z.object({
  /** USD, what the company is billed for those calls (activity_call_log.total_cost_usd). */
  costUsd: z.number().nonnegative(),
  /** Prompt + completion tokens of those calls, as the gateway reported them. */
  tokens: z.number().int().nonnegative(),
  /** How many model calls the reply took (failed attempts included). */
  modelCalls: z.number().int().nonnegative(),
  /** Hosted with eigenInference only: the invoiced EUR of all parts — the amount the chat shows, like the overview. */
  invoicedEur: z.number().nonnegative().optional(),
  /** False while background work the reply set off is still running: the amount is "so far". Absent on old replies. */
  settled: z.boolean().optional(),
  /** The breakdown; absent on replies saved before 0280. */
  parts: z.array(replyCostPartSchema).optional(),
})
export type ReplyCost = z.infer<typeof replyCostSchema>

/** The share of the cap from which the meter shows the red zone. */
export const NEAR_CAP_SHARE = 0.8

/**
 * An amount of a reply's cost in the currency the AI usage overview shows: the invoiced € on the
 * hosted plan with eigenInference (invoicedEur set), otherwise the USD the gateway logged.
 */
export function replyCostAmount(cost: Pick<ReplyCost, 'costUsd' | 'invoicedEur'>): string {
  return cost.invoicedEur !== undefined ? formatAiEur(cost.invoicedEur) : formatAiUsd(cost.costUsd)
}

/** The reply's cost line: "$0.0042 · 1.2k tokens" or "€0.0038 · 1.2k tokens" (tokens left out when none were reported). */
export function replyCostLine(cost: ReplyCost): string {
  const shown = replyCostAmount(cost)
  return cost.tokens > 0 ? `${shown} · ${formatTokens(cost.tokens)}` : shown
}

/** Background work the reply set off still runs: its amount is "so far" (old replies say nothing: final). */
export function replyCostOpen(cost: ReplyCost): boolean {
  return cost.settled === false
}

/** A person's usage today, as settings.my_ai_usage returns it (with `invoiced` on the hosted plan with eigenInference). */
export type AiUsageToday = Omit<MyAiUsageOutput, 'reply'>

export type UsageMeter =
  | { kind: 'capped'; share: number; zone: 'ok' | 'near' | 'over'; spent: string; cap: string; left: string }
  | { kind: 'no_cap'; spent: string }
  | { kind: 'exempt'; spent: string; cap: string }

/** The meter for a person: their share of the cap (red zone from 80 %), no cap, or exempt. */
export function usageMeter(usage: AiUsageToday): UsageMeter {
  const spent = formatAiUsd(usage.spentUsd)
  if (usage.capUsd === null) return { kind: 'no_cap', spent }
  const cap = formatAiUsd(usage.capUsd)
  if (!usage.capApplies) return { kind: 'exempt', spent, cap }
  const share = Math.min(1, usage.spentUsd / usage.capUsd)
  const zone = usage.spentUsd >= usage.capUsd ? 'over' : share >= NEAR_CAP_SHARE ? 'near' : 'ok'
  return { kind: 'capped', share, zone, spent, cap, left: formatAiUsd(usage.remainingUsd ?? 0) }
}

/** The meter in one plain sentence (screen readers, titles). */
export function usageSentence(meter: UsageMeter): string {
  switch (meter.kind) {
    case 'no_cap':
      return m.ai_usage_sentence_no_cap({ spent: meter.spent })
    case 'exempt':
      return m.ai_usage_sentence_exempt({ spent: meter.spent, cap: meter.cap })
    case 'capped':
      return meter.zone === 'over'
        ? m.ai_usage_sentence_over({ spent: meter.spent, cap: meter.cap })
        : m.ai_usage_sentence_capped({ spent: meter.spent, cap: meter.cap, left: meter.left })
  }
}

/** One line of the chat pill's dropdown (wish 2e5c0e37): a product's task and what it cost today. */
export type UsageTaskLine = { key: string; label: string; costUsd: number; invoicedEur?: number; calls: number }

/** Today's breakdown (settings.my_ai_usage breakdown) as task lines, most expensive first. */
export function usageTaskLines(
  overview: Pick<AiUsageOverview, 'products'>,
): UsageTaskLine[] {
  return overview.products
    .flatMap((p) =>
      p.tasks.map((t) => ({
        key: `${p.id}:${t.id ?? ''}`,
        label: p.tasks.length === 1 && t.label === p.label ? p.label : `${p.label} · ${t.label}`,
        costUsd: t.costUsd,
        ...(t.invoicedEur !== undefined ? { invoicedEur: t.invoicedEur } : {}),
        calls: t.calls,
      })),
    )
    .filter((l) => l.calls > 0)
    .sort((a, b) => b.costUsd - a.costUsd || b.calls - a.calls)
}
