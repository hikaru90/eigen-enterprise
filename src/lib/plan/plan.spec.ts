import { describe, expect, it } from 'vitest'
import { planV1 } from '../../../ee/src/fleet/protocol'
import { amountFor, limitsFor, planFromEnv, planSchema, seatsFull, type Plan } from './plan'

const FREE = { storageBytes: { base: 5, perSeat: 0 }, memories: { base: 10, perSeat: 0 }, coworkers: false, backups: false, crm: false, seo: false, ledger: false }
const PRO = { storageBytes: { base: 0, perSeat: 10 }, memories: { base: 0, perSeat: 40 }, coworkers: true, backups: true, crm: true, seo: true, ledger: true }
const free: Plan = { maxSeats: 2, tiers: [{ fromSeats: 1, limits: FREE }], upgrade: { seatCents: 3000 } }
const pro: Plan = { maxSeats: null, tiers: [{ fromSeats: 1, limits: FREE }, { fromSeats: 3, limits: PRO }], upgrade: { seatCents: 3000 } }

describe('the plan', () => {
  it('reads exactly what the fleet protocol sends', () => {
    for (const p of [free, pro]) {
      expect(planSchema.parse(planV1.parse(p))).toEqual(p)
      expect(planFromEnv({ EE_PLAN: JSON.stringify(p) })).toEqual(p)
    }
  })
  it('a plan without crm (an older ee or control plane) does not include the CRM, in ee and in os alike', () => {
    const older = { storageBytes: PRO.storageBytes, memories: PRO.memories, coworkers: true, backups: true }
    const sent = { maxSeats: null, tiers: [{ fromSeats: 1, limits: older }], upgrade: null }
    expect(planV1.parse(sent).tiers[0]!.limits.crm).toBe(false)
    expect(planFromEnv({ EE_PLAN: JSON.stringify(sent) })!.tiers[0]!.limits.crm).toBe(false)
    expect(planV1.parse(sent).tiers[0]!.limits.seo).toBe(false)
    expect(planFromEnv({ EE_PLAN: JSON.stringify(sent) })!.tiers[0]!.limits.seo).toBe(false)
    expect(planSchema.parse(planV1.parse(sent))).toEqual(planV1.parse(sent))
  })
  it('a crm that is not a boolean is no plan', () => {
    const sent = { maxSeats: null, tiers: [{ fromSeats: 1, limits: { ...PRO, crm: 'yes' } }], upgrade: null }
    expect(() => planFromEnv({ EE_PLAN: JSON.stringify(sent) })).toThrow(/EE_PLAN/)
    expect(planV1.safeParse(sent).success).toBe(false)
  })
  it('none set = no limits; a broken one throws, never unlimited by accident', () => {
    expect(planFromEnv({})).toBeNull()
    expect(() => planFromEnv({ EE_PLAN: '{' })).toThrow(/EE_PLAN/)
    expect(() => planFromEnv({ EE_PLAN: '{"maxSeats":2}' })).toThrow(/EE_PLAN/)
  })
  it('Professional starts with the 3rd person and ends when the company is 2 again', () => {
    expect([0, 1, 2, 3, 9, 2].map((n) => limitsFor(pro, n).coworkers)).toEqual([false, false, false, true, true, false])
    expect([2, 3].map((n) => limitsFor(pro, n).crm)).toEqual([false, true])
    expect([2, 3].map((n) => limitsFor(pro, n).seo)).toEqual([false, true])
    expect(limitsFor(free, 3)).toEqual(FREE)
  })
  it('amounts grow per person where the plan says so', () => {
    expect(amountFor(FREE.storageBytes, 2)).toBe(5)
    expect(amountFor(PRO.storageBytes, 4)).toBe(40)
  })
  it('Free is full at 2; without a plan nobody is refused', () => {
    expect([1, 2, 3].map((n) => seatsFull(free, n))).toEqual([false, true, true])
    expect(seatsFull(pro, 50)).toBe(false)
    expect(seatsFull(null, 50)).toBe(false)
  })
})
