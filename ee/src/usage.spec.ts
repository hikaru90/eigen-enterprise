import { describe, expect, it } from 'vitest'
import type { RunResult, System } from './system.ts'
import { readUsage, usageRoute, usageTarget } from './usage.ts'

function box(result: RunResult, calls: string[][] = []): System {
  return {
    run: async (cmd: string, args: string[]) => {
      calls.push([cmd, ...args])
      return result
    },
    now: () => new Date('2026-12-01T10:00:00Z'),
  } as unknown as System
}

const SHOW = [
  'ActiveState=active',
  'ActiveEnterTimestamp=Mon 2026-12-01 09:00:00 UTC',
  'MemoryCurrent=52428800',
  'MemoryPeak=73400320',
  'IPIngressBytes=1000',
  'IPEgressBytes=250000',
].join('\n')

describe('per-app usage from systemd (wish 2e591a0e)', () => {
  it('reads memory now/peak and network bytes of the live unit', async () => {
    const calls: string[][] = []
    const u = await readUsage(box({ code: 0, stdout: SHOW, stderr: '' }, calls), 'shop', {
      kind: 'unit',
      unit: 'ee-shop-b.service',
    })
    expect(calls[0]?.slice(0, 2)).toEqual(['systemctl', 'show'])
    expect(calls[0]?.at(-1)).toBe('ee-shop-b.service')
    expect(u).toMatchObject({
      unit: 'ee-shop-b.service',
      state: 'active',
      since: 'Mon 2026-12-01 09:00:00 UTC',
      memory: {
        current: { available: true, bytes: 52428800 },
        peak: { available: true, bytes: 73400320 },
      },
      network: {
        ingress: { available: true, bytes: 1000 },
        egress: { available: true, bytes: 250000 },
      },
    })
  })

  it('reports untracked counters as unavailable with a reason, never zero', async () => {
    const out =
      'ActiveState=active\nMemoryCurrent=1\nMemoryPeak=[not set]\nIPIngressBytes=18446744073709551615\nIPEgressBytes=18446744073709551615'
    const u = await readUsage(box({ code: 0, stdout: out, stderr: '' }), 'shop', {
      kind: 'unit',
      unit: 'ee-shop-a.service',
    })
    expect(u.memory.peak).toEqual({ available: false, reason: expect.stringContaining('peak') })
    expect(u.network.ingress).toEqual({
      available: false,
      reason: expect.stringContaining('IP accounting'),
    })
    expect(u.since).toBeNull()
  })

  it('a stopped unit has no memory figure', async () => {
    const u = await readUsage(
      box({ code: 0, stdout: SHOW.replace('=active', '=failed'), stderr: '' }),
      'shop',
      { kind: 'unit', unit: 'ee-shop-a.service' },
    )
    expect(u.memory.current).toEqual({ available: false, reason: 'the unit is failed' })
  })

  it('a failing systemctl is the reason on every metric', async () => {
    const u = await readUsage(
      box({ code: 1, stdout: '', stderr: 'Failed to connect to bus' }),
      'shop',
      { kind: 'unit', unit: 'ee-shop-a.service' },
    )
    expect(u.network.egress).toEqual({
      available: false,
      reason: expect.stringContaining('Failed to connect to bus'),
    })
  })

  it('static sites and undeployed apps say why nothing is measured', async () => {
    const s = await readUsage(box({ code: 0, stdout: '', stderr: '' }), 'site', { kind: 'static' })
    expect(s.memory.current).toEqual({
      available: false,
      reason: expect.stringContaining('static'),
    })
    const n = await readUsage(box({ code: 0, stdout: '', stderr: '' }), 'site', {
      kind: 'not-deployed',
    })
    expect(n.unit).toBeNull()
  })

  it('resolves the live slot from the journal', () => {
    const ws = [{ name: 'shop' }, { name: 'site' }, { name: 'new' }]
    const journal = {
      workloads: {
        shop: { active: 'b' as const, staticRoot: null },
        site: { active: null, staticRoot: '/x' },
      },
    }
    expect(usageTarget('shop', ws, journal)).toEqual({ kind: 'unit', unit: 'ee-shop-b.service' })
    expect(usageTarget('site', ws, journal)).toEqual({ kind: 'static' })
    expect(usageTarget('new', ws, journal)).toEqual({ kind: 'not-deployed' })
    expect(usageTarget('gone', ws, journal)).toEqual({ kind: 'unknown' })
  })

  it('serves GET /v1/usage/<name>; 404 for an unknown app; other paths pass', async () => {
    const sys = box({ code: 0, stdout: SHOW, stderr: '' })
    const ok = await usageRoute(sys, 'GET /v1/usage/shop', async () => ({
      kind: 'unit',
      unit: 'ee-shop-a.service',
    }))
    expect(ok?.status).toBe(200)
    expect(
      await usageRoute(sys, 'GET /v1/usage/gone', async () => ({ kind: 'unknown' })),
    ).toMatchObject({ status: 404 })
    expect(
      await usageRoute(sys, 'GET /v1/usage/Bad_Name', async () => ({ kind: 'unknown' })),
    ).toMatchObject({ status: 400 })
    expect(await usageRoute(sys, 'GET /v1/status', async () => ({ kind: 'unknown' }))).toBeNull()
  })
})
