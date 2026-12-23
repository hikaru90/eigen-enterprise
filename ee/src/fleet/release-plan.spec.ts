import { describe, expect, it, vi } from 'vitest'
import type { ClaimFiles } from './claims.ts'
import { readReleasePlan, writeReleasePlan } from './release-plan.ts'

const PATH = '/var/lib/ee/fleet-release-plan.json'
const plan = { release: 'eigenenterprise-0.6.19-aaaaaaaaaaaa', version: '0.6.19', installsAt: '2026-12-23T15:00:00.000Z' }

function files(initial?: string) {
  const store = new Map<string, string>(initial === undefined ? [] : [[PATH, initial]])
  const f = {
    readFile: async (p: string) => store.get(p) ?? null,
    writeFile: vi.fn(async (p: string, c: string) => void store.set(p, c)),
    remove: vi.fn(async (p: string) => void store.delete(p)),
  }
  return { f: f as ClaimFiles & typeof f, store }
}

describe('fleet release plan store', () => {
  it('writes a versioned file only when the plan changed; no file reads as null', async () => {
    const { f, store } = files()
    expect(await readReleasePlan(f, PATH)).toBeNull()
    expect(await writeReleasePlan(f, PATH, plan)).toBe(true)
    expect(JSON.parse(store.get(PATH)!)).toEqual({ version: 1, plan })
    expect(await writeReleasePlan(f, PATH, { ...plan })).toBe(false)
    expect(f.writeFile).toHaveBeenCalledTimes(1)
    const moved = { ...plan, installsAt: '2026-12-23T16:00:00.000Z' }
    expect(await writeReleasePlan(f, PATH, moved)).toBe(true)
    expect(await readReleasePlan(f, PATH)).toEqual(moved)
  })

  it('null removes the file, once', async () => {
    const { f, store } = files(JSON.stringify({ version: 1, plan }))
    expect(await writeReleasePlan(f, PATH, null)).toBe(true)
    expect(store.has(PATH)).toBe(false)
    expect(await writeReleasePlan(f, PATH, null)).toBe(false)
    expect(f.remove).toHaveBeenCalledTimes(1)
  })

  it('a broken file fails a read loudly, naming it; the next poll replaces it', async () => {
    const { f } = files('{"version":1,"plan":{"release":"x"}}')
    await expect(readReleasePlan(f, PATH)).rejects.toThrow(PATH)
    await expect(readReleasePlan(files('not json').f, PATH)).rejects.toThrow(/not JSON/)
    expect(await writeReleasePlan(f, PATH, plan)).toBe(true)
    expect(await readReleasePlan(f, PATH)).toEqual(plan)
  })
})
