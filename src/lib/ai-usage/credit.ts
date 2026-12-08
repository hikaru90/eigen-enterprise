import { z } from 'zod'

/**
 * Prepaid eigenInference (owner, 2026-12-08): a company on our hosting buys AI credit first; nothing is
 * spent before that and nothing is bought by itself. The hosting keeps the purchases and says what the
 * finished days took; os counts the days since and stops the AI when nothing is left. Client-safe.
 */
export const creditStatementSchema = z.discriminatedUnion('prepaid', [
  /** Billed by contract (Enterprise) or never: no credit here. */
  z.object({ prepaid: z.literal(false) }),
  z.object({
    prepaid: z.literal(true),
    paidCents: z.number().int().nonnegative(),
    /** What the days up to and including usedThroughDay took, in EUR. */
    usedEur: z.number().nonnegative(),
    /** null: nothing was ever bought. */
    usedThroughDay: z.iso.date().nullable(),
    stepEuros: z.number().int().positive(),
    minEuros: z.number().int().positive(),
    maxEuros: z.number().int().positive(),
  }),
])
export type CreditStatement = z.infer<typeof creditStatementSchema>

export const aiCreditViewSchema = z.object({
  /** What is left, in EUR; never below 0. */
  leftEur: z.number().nonnegative(),
  /** Everything bought so far, in EUR. */
  paidEur: z.number().nonnegative(),
  stepEuros: z.number().int().positive(),
  minEuros: z.number().int().positive(),
  maxEuros: z.number().int().positive(),
})
export type AiCreditView = z.infer<typeof aiCreditViewSchema>

export type CreditPurchaseResult =
  | { state: 'paid'; credit: AiCreditView }
  /** The bank wants the owner: they confirm on Stripe's page, then the credit arrives. */
  | { state: 'confirm'; confirmUrl: string; credit: AiCreditView }
  | { state: 'declined'; reason: string }
  | { state: 'payment_due' }
