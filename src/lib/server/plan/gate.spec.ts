import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { KernelRegistry } from '$lib/kernel/registry'
import type { Plan } from '$lib/plan/plan'
import { limitedBlobStore } from '$lib/server/drive-files/storage-config'
import { createPlanGate, CRM_NOT_INCLUDED, SEO_NOT_INCLUDED } from './gate'
import { requestUpgrade } from './upgrade'

const MB = 1024 ** 2
const GB = 1024 ** 3
const FREE = { storageBytes: { base: 5 * GB, perSeat: 0 }, memories: { base: 10_000, perSeat: 0 }, coworkers: false, backups: false, crm: false, seo: false, ledger: false }
const PRO = { storageBytes: { base: 0, perSeat: 10 * GB }, memories: { base: 0, perSeat: 40_000 }, coworkers: true, backups: true, crm: true, seo: true, ledger: true }
const free: Plan = { maxSeats: 2, tiers: [{ fromSeats: 1, limits: FREE }], upgrade: { seatCents: 3000 } }
const pro: Plan = { maxSeats: null, tiers: [{ fromSeats: 1, limits: FREE }, { fromSeats: 3, limits: PRO }], upgrade: { seatCents: 3000 } }

function gate(plan: Plan | null, n: { people?: number; invites?: number; storage?: number; memories?: number } = {}) {
  const counts = {
    people: vi.fn(async () => n.people ?? 1),
    openInvites: vi.fn(async () => n.invites ?? 0),
    storageBytes: vi.fn(async () => n.storage ?? 0),
    memories: vi.fn(async () => n.memories ?? 0),
  }
  return { gate: createPlanGate({ plan: () => plan, counts }), counts }
}
const refused = (limit: string) => ({ code: 'plan_limit', details: { limit } })
const no = async () => false

describe('the plan gate', () => {
  it('without a plan (self-hosted) nothing is refused and nothing is counted', async () => {
    const { gate: g, counts } = gate(null, { people: 99, storage: 999 * GB, memories: 1e9 })
    await g.assertSeatFree()
    await g.assertStorage(GB, no)
    await g.assertMemory()
    await g.assertTool('coworkers.create')
    await g.assertBackups()
    await g.assertCrm()
    expect(await g.includes('crm')).toBe(true)
    expect(await g.memoryRoom()).toBeNull()
    for (const c of Object.values(counts)) expect(c).not.toHaveBeenCalled()
  })
  it('people: Free takes 2, Professional any number', async () => {
    await gate(free, { people: 1 }).gate.assertSeatFree()
    await expect(gate(free, { people: 2 }).gate.assertSeatFree()).rejects.toMatchObject(refused('people'))
    await gate(pro, { people: 2 }).gate.assertSeatFree()
  })
  it('storage: up to the limit, per person on Professional; small saves and bytes already stored always go through', async () => {
    const full = gate(free, { people: 2, storage: 5 * GB }).gate
    await expect(full.assertStorage(2 * MB, no)).rejects.toMatchObject(refused('storage'))
    await full.assertStorage(MB, no)
    await full.assertStorage(2 * MB, async () => true)
    await gate(free, { storage: 4 * GB }).gate.assertStorage(GB, no)
    await gate(pro, { people: 3, storage: 29 * GB }).gate.assertStorage(GB, no)
    await expect(gate(pro, { people: 3, storage: 30 * GB }).gate.assertStorage(2 * MB, no)).rejects.toMatchObject(refused('storage'))
  })
  it('memories: the brain stops at the limit and goes on when the 3rd person joins', async () => {
    expect(await gate(free, { memories: 9_990 }).gate.memoryRoom()).toBe(10)
    await expect(gate(free, { memories: 10_000 }).gate.assertMemory()).rejects.toMatchObject(refused('memories'))
    await expect(gate(pro, { people: 2, memories: 10_000 }).gate.assertMemory()).rejects.toMatchObject(refused('memories'))
    expect(await gate(pro, { people: 3, memories: 10_000 }).gate.memoryRoom()).toBe(110_000)
  })
  it('co-workers and backups: from the 3rd person; removing or reading co-workers always works', async () => {
    const two = gate(pro, { people: 2 }).gate
    for (const t of ['coworkers.create', 'coworkers.enable', 'coworkers.turn']) await expect(two.assertTool(t)).rejects.toMatchObject(refused('coworkers'))
    for (const t of ['kernel.backup_run', 'substrate.backup_status']) await expect(two.assertTool(t)).rejects.toMatchObject(refused('backups'))
    for (const t of ['coworkers.list', 'coworkers.remove', 'coworkers.disable', 'kernel.export_company']) await two.assertTool(t)
    const three = gate(pro, { people: 3 }).gate
    for (const t of ['coworkers.create', 'coworkers.turn', 'kernel.backup_run']) await three.assertTool(t)
  })
  it('the CRM: from the 3rd person, refused with the plan’s own message; the tool registry leaves it to the module', async () => {
    await expect(gate(free).gate.assertCrm()).rejects.toMatchObject({ ...refused('crm'), message: CRM_NOT_INCLUDED })
    await expect(gate(pro, { people: 2 }).gate.assertCrm()).rejects.toMatchObject(refused('crm'))
    await gate(pro, { people: 3 }).gate.assertCrm()
    expect([await gate(free).gate.includes('crm'), await gate(pro, { people: 3 }).gate.includes('crm'), await gate(null).gate.includes('crm')]).toEqual([false, true, true])
    await gate({ ...pro, maxSeats: null, tiers: [{ fromSeats: 1, limits: { ...PRO, storageBytes: null, memories: null } }] }).gate.assertCrm()
    // Reads and exports after a downgrade: the module refuses its writes only, never by tool name here.
    await gate(free).gate.assertTool('crm.records_list')
  })
  it('SEO: from the 3rd person, refused with the plan’s own message; the tool registry leaves it to the module', async () => {
    await expect(gate(free).gate.assertSeo()).rejects.toMatchObject({ ...refused('seo'), message: SEO_NOT_INCLUDED })
    await expect(gate(pro, { people: 2 }).gate.assertSeo()).rejects.toMatchObject(refused('seo'))
    await gate(pro, { people: 3 }).gate.assertSeo()
    expect([await gate(free).gate.includes('seo'), await gate(pro, { people: 3 }).gate.includes('seo'), await gate(null).gate.includes('seo')]).toEqual([false, true, true])
    await gate(free).gate.assertTool('search_console.top_queries')
  })
  it('usage: what is used of what, and whether the next person needs the owner’s yes', async () => {
    expect(await gate(free, { people: 1, invites: 1, storage: GB, memories: 5 }).gate.usage()).toEqual({
      limited: true, people: { used: 1, invited: 1, max: 2 }, storageBytes: { used: GB, max: 5 * GB }, memories: { used: 5, max: 10_000 },
      coworkers: false, backups: false, crm: false, seo: false, ledger: false, nextPerson: { seatCents: 3000, needsUpgrade: true },
    })
    expect(await gate(pro, { people: 3 }).gate.usage()).toMatchObject({ coworkers: true, backups: true, crm: true, seo: true, ledger: true })
    expect(await gate(null).gate.usage()).toMatchObject({ limited: false, coworkers: true, crm: true, seo: true, ledger: true, nextPerson: null, people: { max: null } })
  })
})

describe('where it is asked', () => {
  it('the tool registry refuses before the handler runs', async () => {
    const handler = vi.fn(async () => ({}))
    const registry = new KernelRegistry({ planGate: gate(free).gate.assertTool })
    registry.register({ name: 'coworkers.create', module: 'coworkers', summary: 's', auditClass: 'read', inputSchema: z.object({}), permission: { roles: ['admin'] }, handler })
    await expect(registry.execute('coworkers.create', {}, { principal: { id: 'u', kind: 'human', roles: ['admin'] }, requestId: 'r' })).rejects.toMatchObject(refused('coworkers'))
    expect(handler).not.toHaveBeenCalled()
  })
  it('the blob store: a refused file is never written, neither put nor staged', async () => {
    const put = vi.fn()
    const commit = vi.fn()
    const staged = { sha256: 'a'.repeat(64), size: 2 * MB, commit, read: vi.fn(), discard: vi.fn() }
    const store = limitedBlobStore({ put, has: no, stage: async () => staged } as never, gate(free, { storage: 5 * GB }).gate.assertStorage)
    await expect(store.put(new Uint8Array(2 * MB))).rejects.toMatchObject(refused('storage'))
    await expect((await store.stage((async function* () {})())).commit()).rejects.toMatchObject(refused('storage'))
    expect(put).not.toHaveBeenCalled()
    expect(commit).not.toHaveBeenCalled()
  })
})

describe('the upgrade request', () => {
  const config = { apiBase: 'https://cloud.test', token: 't'.repeat(40) }
  const ask = (status: number, body: unknown) => {
    const fetch = vi.fn(async () => new Response(JSON.stringify(body), { status }))
    return { fetch, run: () => requestUpgrade({ seatCents: 3000, confirmedBy: 'o@k.co' }, { config, fetch: fetch as never }) }
  }
  it('sends the price and who agreed, and returns the new plan', async () => {
    const a = ask(200, { plan: pro })
    expect(await a.run()).toEqual(pro)
    const [url, init] = a.fetch.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://cloud.test/api/plan/v1/upgrade')
    expect(JSON.parse(String(init.body))).toEqual({ seatCents: 3000, confirmedBy: 'o@k.co' })
  })
  it('says plainly why not', async () => {
    await expect(ask(409, { error: 'price_changed', seatCents: 4000 }).run()).rejects.toThrow(/price has changed/)
    await expect(ask(402, { error: 'payment_due' }).run()).rejects.toThrow(/unpaid/)
    await expect(ask(500, {}).run()).rejects.toThrow(/500/)
    await expect(requestUpgrade({ seatCents: 1, confirmedBy: 'o@k.co' }, { config: null, fetch })).rejects.toMatchObject({ code: 'not_configured' })
  })
})
