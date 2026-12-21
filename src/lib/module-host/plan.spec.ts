import { describe, expect, it, vi } from 'vitest'
import type { Plan } from '$lib/plan/plan'
import { officialSdkPlan } from './official-sdk'

/** ctx.plan (CRM groundwork): a module asks the core's own plan gate, and is refused with its error. */

const live = vi.hoisted(() => ({ plan: null as Plan | null }))

vi.mock('$lib/server/plan', async () => {
  const { createPlanGate } = await import('$lib/server/plan/gate')
  const counts = { people: async () => 1, openInvites: async () => 0, storageBytes: async () => 0, memories: async () => 0 }
  return { planGate: createPlanGate({ plan: () => live.plan, counts }) }
})

const FREE = { storageBytes: null, memories: null, coworkers: false, backups: false, crm: false, seo: false, ledger: false }
const free: Plan = { maxSeats: 2, tiers: [{ fromSeats: 1, limits: FREE }], upgrade: null }

describe('ctx.plan', () => {
  it('self-hosted: everything is included', async () => {
    live.plan = null
    expect(await officialSdkPlan.includes('crm')).toBe(true)
    await officialSdkPlan.assertIncluded('crm')
  })
  it('Free: the CRM is not included, and asserting it is the gate’s plan_limit refusal', async () => {
    live.plan = free
    expect(await officialSdkPlan.includes('crm')).toBe(false)
    await expect(officialSdkPlan.assertIncluded('crm')).rejects.toMatchObject({ code: 'plan_limit', details: { limit: 'crm' } })
    expect(await officialSdkPlan.includes('seo')).toBe(false)
    await expect(officialSdkPlan.assertIncluded('seo')).rejects.toMatchObject({ code: 'plan_limit', details: { limit: 'seo' } })
    await expect(officialSdkPlan.assertIncluded('coworkers')).rejects.toMatchObject({ code: 'plan_limit', details: { limit: 'coworkers' } })
  })
})
