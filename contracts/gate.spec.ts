import type { CoreApiLock, LockedTool } from './lock'
import { describe, expect, it } from 'vitest'
import { checkLock, HUB_CATALOG_PATH, hubCatalogOf, LOCK_PATH, SDK_PATH, writeLock, type GateFiles } from './gate'
import { serializeLock } from './lock'
import { generateSdk } from './sdk-gen'

function memoryFiles(
  initial: Record<string, string> = {},
): GateFiles & { store: Map<string, string> } {
  const store = new Map(Object.entries(initial))
  return { store, read: (p) => store.get(p) ?? null, write: (p, t) => void store.set(p, t) }
}

const t = (name: string): LockedTool => ({
  name,
  module: 'x',
  auditClass: 'read',
  permission: { roles: ['member'] },
  approval: { risk: null, always: false, gated: false },
  input: { type: 'object', properties: {}, required: [], additionalProperties: false },
  output: null,
})

const lockOf = (...names: string[]): CoreApiLock => ({
  coreApi: '1.0.0',
  tools: names.map(t),
  events: [],
  uiSlots: [],
})
const committed = (lock: CoreApiLock) =>
  memoryFiles({
    [LOCK_PATH]: serializeLock(lock),
    [SDK_PATH]: generateSdk(JSON.parse(serializeLock(lock))),
    [HUB_CATALOG_PATH]: hubCatalogOf(lock, []),
  })
const base = { deprecations: [], withdrawals: [], release: '0.5.40', today: '2026-11-24' }

describe('contract:check', () => {
  it('passes when the lock and the SDK are what the working tree generates', () => {
    expect(
      checkLock({ ...base, current: lockOf('x.a'), files: committed(lockOf('x.a')) }),
    ).toMatchObject({ ok: true, problems: [] })
  })

  it('an additive change is fine but the stale lock fails with the command to run', () => {
    const result = checkLock({
      ...base,
      current: lockOf('x.a', 'x.b'),
      files: committed(lockOf('x.a')),
    })
    expect(result.ok).toBe(false)
    expect(result.problems).toEqual([expect.stringMatching(/stale.*run npm run contract:lock/)])
  })

  it('a breaking change fails as a breaking change, not only as staleness', () => {
    const result = checkLock({ ...base, current: lockOf(), files: committed(lockOf('x.a')) })
    expect(result.problems.some((p) => p.includes('breaking change tool:x.a'))).toBe(true)
  })

  it('a hand-edited SDK fails', () => {
    const files = committed(lockOf('x.a'))
    files.store.set(SDK_PATH, `${files.store.get(SDK_PATH)}// edited\n`)
    expect(checkLock({ ...base, current: lockOf('x.a'), files }).problems).toEqual([
      expect.stringMatching(/sdk\/core-api\.ts is not what the lock generates/),
    ])
  })

  it('a missing lock fails loud', () => {
    expect(checkLock({ ...base, current: lockOf('x.a'), files: memoryFiles() }).problems).toEqual([
      expect.stringMatching(/missing: run npm run contract:lock/),
    ])
  })
})

describe('contract:lock', () => {
  it('records an additive change (lock and SDK), after which the check passes', () => {
    const files = committed(lockOf('x.a'))
    expect(writeLock({ ...base, current: lockOf('x.a', 'x.b'), files }).ok).toBe(true)
    expect(checkLock({ ...base, current: lockOf('x.a', 'x.b'), files }).ok).toBe(true)
    expect(files.store.get(SDK_PATH)).toContain('"x.b"')
  })

  it('records the removal of a withdrawn tool, within the same major', () => {
    const files = committed(lockOf('x.a', 'x.b'))
    const withdrawals = [{ item: 'tool:x.b', approvedOn: '2026-11-24', reason: 'nobody had it on' }]
    expect(writeLock({ ...base, withdrawals, current: lockOf('x.a'), files }).ok).toBe(true)
    expect(checkLock({ ...base, withdrawals, current: lockOf('x.a'), files }).ok).toBe(true)
  })

  it('refuses to record a breaking change the gate refuses, and writes nothing', () => {
    const files = committed(lockOf('x.a'))
    const before = new Map(files.store)
    const result = writeLock({ ...base, current: lockOf(), files })
    expect(result.ok).toBe(false)
    expect(result.problems.join('\n')).toContain('tool:x.a')
    expect(files.store).toEqual(before)
  })

  it('bootstraps the first lock', () => {
    const files = memoryFiles()
    expect(writeLock({ ...base, current: lockOf('x.a'), files }).ok).toBe(true)
    expect(files.store.get(LOCK_PATH)).toBe(serializeLock(lockOf('x.a')))
  })
})

describe('the module hub catalog', () => {
  it('is written with the lock, names what is deprecated, and a stale one fails the check', () => {
    const files = committed(lockOf('x.a'))
    const deprecations = [
      { item: 'tool:x.a', since: '0.5.40', sinceDate: '2026-11-24', replacement: 'tool:x.b', howToMigrate: 'call x.b' },
    ]
    const input = { ...base, deprecations, current: lockOf('x.b', 'x.a'), files }
    expect(writeLock(input).ok).toBe(true)
    expect(JSON.parse(files.store.get(HUB_CATALOG_PATH)!)).toEqual({
      coreApi: '1.0.0',
      tools: ['x.a', 'x.b'],
      events: [],
      slots: [],
      deprecated: ['tool:x.a'],
    })
    expect(checkLock(input).ok).toBe(true)
    files.store.set(HUB_CATALOG_PATH, '{}\n')
    expect(checkLock(input).problems).toEqual([expect.stringContaining('module-hub-catalog.json')])
  })
})
