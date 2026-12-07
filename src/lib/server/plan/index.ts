import type postgres from 'postgres'
import { planFromEnv, type Plan } from '$lib/plan/plan'
import { createPlanGate } from './gate'

/**
 * The live plan gate. The plan is EE_PLAN; right after an upgrade the hosting's answer counts until
 * ee restarts os with the same plan (its next poll, within a minute or so).
 */

let upgraded: Plan | null = null
export const currentPlan = (): Plan | null => upgraded ?? planFromEnv(process.env)

let sqlRef: postgres.Sql | null = null
/** Company-wide counts run on the admin connection: thoughts and mail are row-level secured per person. */
async function adminSql(): Promise<postgres.Sql> {
  if (!sqlRef) sqlRef = (await import('$lib/server/job-queue/admin-db')).createAdminSql(1)
  return sqlRef
}

export const planGate = createPlanGate({
  plan: currentPlan,
  counts: {
    people: async () => (await import('$lib/server/fleet/seat-count')).countSeats(),
    openInvites: async () => (await (await import('$lib/server/members/db-store')).dbMemberStore.listOpenInvites(new Date())).length,
    storageBytes: async () => (await import('./counts')).storageBytes(await adminSql()),
    memories: async () => (await import('./counts')).memories(await adminSql()),
  },
})

/** The owner accepted `seatCents` per further person: Free becomes Professional now. */
export async function upgradePlan(input: { seatCents: number; confirmedBy: string }): Promise<void> {
  const [{ requestUpgrade }, { readDomainsConfig }] = await Promise.all([import('./upgrade'), import('$lib/server/domains/config')])
  const plan = await requestUpgrade(input, { config: readDomainsConfig(process.env), fetch })
  if (plan) upgraded = plan
}

/** For inviting (members/service.ts): no plan limit = no count. */
export async function planSeats(): Promise<{ people: number; max: number | null }> {
  const max = currentPlan()?.maxSeats ?? null
  return { max, people: max === null ? 0 : await (await import('$lib/server/fleet/seat-count')).countSeats() }
}

export async function billingPortalUrl(): Promise<string> {
  const [{ requestPortal }, { readDomainsConfig }] = await Promise.all([import('./upgrade'), import('$lib/server/domains/config')])
  return requestPortal({ config: readDomainsConfig(process.env), fetch })
}
