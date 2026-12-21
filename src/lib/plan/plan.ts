import { z } from 'zod'

/**
 * The company's plan on our hosting (plan/plan-limits.md): what it may use, for os to enforce.
 * ee sets `EE_PLAN` from the fleet's desired state (ee/src/fleet/protocol.ts planV1, kept equal by
 * plan.spec.ts). A self-hosted install has none, and no limits. Pure: shared by server and browser.
 */

const amountSchema = z.object({ base: z.number().int().min(0), perSeat: z.number().int().min(0) })
export type PlanAmount = z.infer<typeof amountSchema>

const limitsSchema = z.object({
  storageBytes: amountSchema.nullable(),
  memories: amountSchema.nullable(),
  coworkers: z.boolean(),
  backups: z.boolean(),
  /**
   * The CRM module (Pro only). Absent = NOT included: an ee or control plane older than this field
   * never sends it, and a plan that does not say so must never unlock a paid feature (fail closed).
   * The plan's only defaults (with `seo`); ee's planV1 has the same ones.
   */
  crm: z.boolean().default(false),
  /** The SEO module (Pro only, owner 2026-12-15). Absent = NOT included, as `crm`. */
  seo: z.boolean().default(false),
  /** The business ledger (GoBD archive + bookkeeping). Pro only (owner 2026-12-21). Absent = NOT included, as crm/seo. */
  ledger: z.boolean().default(false),
})
export type PlanLimits = z.infer<typeof limitsSchema>

export const planSchema = z.object({
  maxSeats: z.number().int().min(1).nullable(),
  tiers: z.array(z.object({ fromSeats: z.number().int().min(1), limits: limitsSchema })).min(1),
  upgrade: z.object({ seatCents: z.number().int().positive() }).nullable(),
})
export type Plan = z.infer<typeof planSchema>

/** EE_PLAN → the plan; unset = null (no limits). Anything else that is no plan throws: never "unlimited" by accident. */
export function planFromEnv(env: Record<string, string | undefined>): Plan | null {
  const raw = env.EE_PLAN?.trim()
  if (!raw) return null
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch {
    throw new Error('EE_PLAN is not JSON (ee sets it from the hosting’s desired state).')
  }
  const parsed = planSchema.safeParse(json)
  if (!parsed.success) throw new Error(`EE_PLAN is not a plan: ${parsed.error.message}`)
  return parsed.data
}

/** The limits for a company of `people`: the highest tier it reaches. An empty company has the first one. */
export function limitsFor(plan: Plan, people: number): PlanLimits {
  let limits = plan.tiers[0]!.limits
  for (const t of plan.tiers) if (t.fromSeats <= people) limits = t.limits
  return limits
}

export const amountFor = (a: PlanAmount, people: number): number => a.base + a.perSeat * people

/** No further person may join (or be invited) on this plan. `taken` = people + open invites. */
export const seatsFull = (plan: Plan | null, taken: number): boolean => plan !== null && plan.maxSeats !== null && taken >= plan.maxSeats

/** What Settings → Members and settings.plan_get show. */
export const planUsageSchema = z.object({
  /** false: a self-hosted or comped company, without limits. */
  limited: z.boolean(),
  people: z.object({ used: z.number(), invited: z.number(), max: z.number().nullable() }),
  storageBytes: z.object({ used: z.number(), max: z.number().nullable() }),
  memories: z.object({ used: z.number(), max: z.number().nullable() }),
  coworkers: z.boolean(),
  backups: z.boolean(),
  crm: z.boolean(),
  seo: z.boolean(),
  ledger: z.boolean(),
  /** The price of each further person (EUR cents per month, before VAT) and whether the owner must accept it first. */
  nextPerson: z.object({ seatCents: z.number(), needsUpgrade: z.boolean() }).nullable(),
})
export type PlanUsage = z.infer<typeof planUsageSchema>
