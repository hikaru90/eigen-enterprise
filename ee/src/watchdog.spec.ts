import type { RunResult, System } from './system.ts'
import type { AddressInfo } from 'node:net'
import { createServer, type Server } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { emptyJournal, type Journal } from './journal.ts'
import { PATHS } from './paths.ts'
import { appContractSchema } from './spec.ts'
import {
  holdWatchdog,
  httpProbe,
  Watchdog,
  WATCHDOG_LIMITS,
  watchdogHeld,
  watchdogHoldFile,
  watchdogTargets,
  type ProbeResult,
  type WatchdogDeps,
  type WatchdogTarget,
} from './watchdog.ts'

const OS: WatchdogTarget = { workload: 'os', slot: 'b', unit: 'ee-os-b.service', port: 4101, release: 'r1', path: '/healthz', intervalMs: 30_000 }

/** A watchdog on a fake clock, probe, systemctl and journal. */
function harness(over: Partial<WatchdogDeps> = {}) {
  const h = {
    t: 0,
    targets: [OS] as WatchdogTarget[],
    targetErrors: [] as string[],
    /** The next probe answers (shifted); empty = healthy. */
    answers: [] as ProbeResult[],
    probes: [] as { port: number; path: string; timeoutMs: number }[],
    runs: [] as string[][],
    runResult: { code: 0, stdout: '', stderr: '' } as RunResult,
    busy: null as string | null,
    events: [] as { type: string; workload: string; message: string; data: Record<string, unknown> }[],
    logs: [] as string[],
    exclusiveCalls: 0,
  }
  const deps: WatchdogDeps = {
    now: () => h.t,
    targets: async () => ({ targets: h.targets, errors: h.targetErrors }),
    probe: async (port, path, timeoutMs) => {
      h.probes.push({ port, path, timeoutMs })
      return h.answers.shift() ?? { ok: true }
    },
    run: async (cmd, args) => {
      h.runs.push([cmd, ...args])
      return h.runResult
    },
    busy: async () => h.busy,
    exclusive: async (fn) => {
      h.exclusiveCalls++
      return fn()
    },
    record: async (type, workload, message, data) => void h.events.push({ type, workload, message, data }),
    log: (l) => void h.logs.push(l),
    ...over,
  }
  const w = new Watchdog(deps)
  const fail = (reason = 'HTTP 503: {"ok":false,"reason":"pool exhausted"}'): ProbeResult => ({ ok: false, reason })
  /** Advance the clock and run one step. */
  const at = async (ms: number) => {
    h.t = ms
    await w.step()
  }
  return { h, w, fail, at }
}

const restarts = (runs: string[][]) => runs.filter((r) => r[0] === 'systemctl' && r[1] === 'restart')

describe('watchdog: the failure counter', () => {
  it('probes the active slot on its declared port and path, with the probe timeout', async () => {
    const { h, at } = harness()
    await at(0)
    expect(h.probes).toEqual([{ port: 4101, path: '/healthz', timeoutMs: WATCHDOG_LIMITS.probeTimeoutMs }])
  })

  it('probes once per declared interval, not on every step', async () => {
    const { h, at } = harness()
    await at(0)
    await at(10_000)
    await at(29_999)
    expect(h.probes).toHaveLength(1)
    await at(30_000)
    expect(h.probes).toHaveLength(2)
  })

  it('does not restart after fewer than 3 failures in a row', async () => {
    const { h, at, fail } = harness()
    h.answers.push(fail(), fail())
    await at(0)
    await at(30_000)
    expect(restarts(h.runs)).toEqual([])
  })

  it('a success in between resets the count', async () => {
    const { h, at, fail } = harness()
    h.answers.push(fail(), fail(), { ok: true }, fail(), fail())
    for (let i = 0; i < 5; i++) await at(i * 30_000)
    expect(restarts(h.runs)).toEqual([])
  })
})

describe('watchdog: the restart decision', () => {
  it('restarts the slot unit after 3 failures in a row and records the reasons', async () => {
    const { h, at, fail } = harness()
    h.answers.push(fail('no answer within 5s'), fail('no answer within 5s'), fail('HTTP 503: {"ok":false,"reason":"pool exhausted"}'))
    await at(0)
    await at(30_000)
    await at(60_000)
    expect(restarts(h.runs)).toEqual([['systemctl', 'restart', 'ee-os-b.service']])
    expect(h.exclusiveCalls).toBe(1)
    const e = h.events.find((x) => x.type === 'workload.watchdog_restarted')!
    expect(e.workload).toBe('os')
    expect(e.message).toContain('ee-os-b.service')
    expect(e.message).toContain('/healthz')
    expect(e.data).toMatchObject({ unit: 'ee-os-b.service', slot: 'b', release: 'r1', path: '/healthz' })
    expect((e.data['failures'] as { reason: string }[]).map((f) => f.reason)).toEqual([
      'no answer within 5s',
      'no answer within 5s',
      'HTTP 503: {"ok":false,"reason":"pool exhausted"}',
    ])
    expect(h.logs.some((l) => l.includes('restarted ee-os-b.service'))).toBe(true)
  })

  it('records a failed restart loudly', async () => {
    const { h, at, fail } = harness()
    h.runResult = { code: 1, stdout: '', stderr: 'Job for ee-os-b.service failed.' }
    h.answers.push(fail(), fail(), fail())
    for (let i = 0; i < 3; i++) await at(i * 30_000)
    const e = h.events.find((x) => x.type === 'workload.watchdog_restart_failed')!
    expect(e.message).toContain('Job for ee-os-b.service failed.')
    expect(h.logs.some((l) => l.includes('Job for ee-os-b.service failed.'))).toBe(true)
  })

  it('does not restart when a deploy moved the slot between the probe and the restart', async () => {
    const { h, at, fail } = harness({
      exclusive: async (fn) => {
        // A deploy ran first in the queue: b is retired, a is live.
        h.targets = [{ ...OS, slot: 'a', unit: 'ee-os-a.service', port: 4100, release: 'r2' }]
        return fn()
      },
    })
    h.answers.push(fail(), fail(), fail())
    for (let i = 0; i < 3; i++) await at(i * 30_000)
    expect(restarts(h.runs)).toEqual([])
    expect(h.events).toEqual([])
  })

  it('a new release or slot starts the count afresh', async () => {
    const { h, at, fail } = harness()
    h.answers.push(fail(), fail())
    await at(0)
    await at(30_000)
    h.targets = [{ ...OS, slot: 'a', unit: 'ee-os-a.service', port: 4100, release: 'r2' }]
    h.answers.push(fail())
    await at(60_000)
    expect(restarts(h.runs)).toEqual([])
    expect(h.probes.at(-1)).toMatchObject({ port: 4100 })
  })

  it('watches each workload on its own', async () => {
    const app: WatchdogTarget = { workload: 'shop', slot: 'a', unit: 'ee-shop-a.service', port: 4102, release: 's1', path: '/up', intervalMs: 30_000 }
    const { h, at } = harness({
      probe: async (port, path) => {
        h.probes.push({ port, path, timeoutMs: 0 })
        return port === 4102 ? { ok: false, reason: 'connection failed: ECONNREFUSED' } : { ok: true }
      },
    })
    h.targets = [OS, app]
    for (let i = 0; i < 3; i++) await at(i * 30_000)
    expect(restarts(h.runs)).toEqual([['systemctl', 'restart', 'ee-shop-a.service']])
  })
})

describe('watchdog: the grace period', () => {
  it('does not probe for the grace period after a restart, so the slot can boot', async () => {
    const { h, at, fail } = harness()
    h.answers.push(fail(), fail(), fail())
    for (let i = 0; i < 3; i++) await at(i * 30_000)
    const restartedAt = 60_000
    const before = h.probes.length
    await at(restartedAt + 30_000)
    await at(restartedAt + WATCHDOG_LIMITS.graceMs - 1)
    expect(h.probes).toHaveLength(before)
    await at(restartedAt + WATCHDOG_LIMITS.graceMs)
    expect(h.probes).toHaveLength(before + 1)
  })
})

describe('watchdog: no restart loop', () => {
  /** Three failures from `start`, one per interval; returns the time of the third. */
  async function threeFailures(x: ReturnType<typeof harness>, start: number): Promise<number> {
    x.h.answers.push(x.fail(), x.fail(), x.fail())
    for (let i = 0; i < 3; i++) await x.at(start + i * 30_000)
    return start + 60_000
  }

  it('failing again within 10 min of a watchdog restart backs off instead of restarting at once', async () => {
    const x = harness()
    const first = await threeFailures(x, 0)
    expect(restarts(x.h.runs)).toHaveLength(1)
    const third = await threeFailures(x, first + WATCHDOG_LIMITS.graceMs)
    expect(restarts(x.h.runs)).toHaveLength(1)
    const e = x.h.events.find((ev) => ev.type === 'workload.watchdog_backoff')!
    expect(e.data).toMatchObject({ unit: 'ee-os-b.service', streak: 1, holdMs: WATCHDOG_LIMITS.backoffBaseMs })
    expect(x.h.logs.some((l) => l.startsWith('✗') && l.includes('again'))).toBe(true)
    // Still failing when the hold is over: now it restarts.
    let t = third
    while (t < third + WATCHDOG_LIMITS.backoffBaseMs) {
      t += 30_000
      x.h.answers.push(x.fail())
      await x.at(t)
    }
    expect(restarts(x.h.runs)).toHaveLength(2)
  })

  it('the hold doubles with every quick repeat and stops at the cap', async () => {
    const x = harness()
    let t = await threeFailures(x, 0)
    const holds: number[] = []
    for (let round = 0; round < 7; round++) {
      t = await threeFailures(x, t + WATCHDOG_LIMITS.graceMs)
      const ev = x.h.events.filter((e) => e.type === 'workload.watchdog_backoff').at(-1)!
      holds.push(ev.data['holdMs'] as number)
      const n = restarts(x.h.runs).length
      while (restarts(x.h.runs).length === n) {
        t += 30_000
        x.h.answers.push(x.fail())
        await x.at(t)
      }
    }
    const base = WATCHDOG_LIMITS.backoffBaseMs
    expect(holds).toEqual([base, base * 2, base * 4, base * 8, WATCHDOG_LIMITS.backoffCapMs, WATCHDOG_LIMITS.backoffCapMs, WATCHDOG_LIMITS.backoffCapMs].map((h) => Math.min(h, WATCHDOG_LIMITS.backoffCapMs)))
    expect(Math.max(...holds)).toBe(WATCHDOG_LIMITS.backoffCapMs)
  })

  it('a slot that recovers during the hold is not restarted', async () => {
    const x = harness()
    const first = await threeFailures(x, 0)
    const third = await threeFailures(x, first + WATCHDOG_LIMITS.graceMs)
    x.h.answers.push({ ok: true })
    await x.at(third + 30_000)
    for (let t = third + 60_000; t < third + WATCHDOG_LIMITS.backoffCapMs; t += 30_000) await x.at(t)
    expect(restarts(x.h.runs)).toHaveLength(1)
  })

  it('failing again more than 10 min after a restart restarts at once (a new incident)', async () => {
    const x = harness()
    const first = await threeFailures(x, 0)
    await threeFailures(x, first + WATCHDOG_LIMITS.flapWindowMs)
    expect(restarts(x.h.runs)).toHaveLength(2)
    expect(x.h.events.some((e) => e.type === 'workload.watchdog_backoff')).toBe(false)
  })
})

describe('watchdog: never fights a switch or install', () => {
  it('does not probe or restart while ee is busy, and says so once', async () => {
    const { h, at, fail } = harness()
    h.busy = 'an update from Settings → Updates is running'
    h.answers.push(fail(), fail(), fail())
    for (let i = 0; i < 5; i++) await at(i * 30_000)
    expect(h.probes).toEqual([])
    expect(restarts(h.runs)).toEqual([])
    expect(h.logs.filter((l) => l.includes('paused'))).toHaveLength(1)
  })

  it('failures before a busy spell still count once it is over (same slot)', async () => {
    const { h, at, fail } = harness()
    h.answers.push(fail(), fail(), fail())
    await at(0)
    await at(30_000)
    h.busy = 'ee is applying a change'
    await at(60_000)
    h.busy = null
    await at(90_000)
    expect(restarts(h.runs)).toHaveLength(1)
    expect(h.logs.some((l) => l.includes('resumed'))).toBe(true)
  })

  it('one step at a time: a step that is still running is not started again', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const { h, w } = harness({
      probe: async () => {
        await gate
        return { ok: true }
      },
    })
    const a = w.step()
    await w.step()
    release()
    await a
    expect(h.runs).toEqual([])
  })

  it('reports a workload it cannot read the declaration of, once per distinct error', async () => {
    const { h, at } = harness()
    h.targetErrors = ['os: the live release r1 has no ee.json']
    await at(0)
    await at(5_000)
    expect(h.logs.filter((l) => l.includes('no ee.json'))).toHaveLength(1)
  })
})

describe('ee.json: the watchdog declaration', () => {
  const base = { runtime: 'node', node: '22', start: ['node', 'build/index.js'] }

  it('accepts a path and an interval, and defaults the interval to 30 s', () => {
    expect(appContractSchema.parse({ ...base, watchdog: { path: '/healthz', intervalSeconds: 15 } }).watchdog).toEqual({ path: '/healthz', intervalSeconds: 15 })
    expect(appContractSchema.parse({ ...base, watchdog: { path: '/healthz' } }).watchdog).toEqual({ path: '/healthz', intervalSeconds: 30 })
    expect(appContractSchema.parse(base).watchdog).toBeUndefined()
  })

  it.each([
    ['no leading slash', { path: 'healthz' }],
    ['a full URL', { path: 'http://evil/healthz' }],
    ['a query string', { path: '/healthz?x=1' }],
    ['whitespace', { path: '/health z' }],
    ['a dot segment', { path: '/../healthz' }],
    ['an interval too short', { path: '/healthz', intervalSeconds: 1 }],
    ['an interval too long', { path: '/healthz', intervalSeconds: 3601 }],
    ['a fractional interval', { path: '/healthz', intervalSeconds: 2.5 }],
    ['an unknown key', { path: '/healthz', failures: 9 }],
  ])('rejects %s', (_why, watchdog) => {
    expect(appContractSchema.safeParse({ ...base, watchdog }).success).toBe(false)
  })

  it('rejects a watchdog on a static workload (no process to restart)', () => {
    const r = appContractSchema.safeParse({ runtime: 'static', staticDir: 'dist', watchdog: { path: '/healthz' } })
    expect(r.success).toBe(false)
    expect(JSON.stringify(r.error?.issues)).toContain('static')
  })
})

/** Files in memory; /proc/<pid> exists for the pids in `alive`. */
function memSys(files: Record<string, string> = {}, alive: number[] = []) {
  const m = new Map(Object.entries(files))
  const sys: Pick<System, 'readFile' | 'writeFile' | 'exists' | 'remove'> = {
    readFile: async (p) => m.get(p) ?? null,
    writeFile: async (p, c) => void m.set(p, c),
    exists: async (p) => m.has(p) || alive.some((pid) => p === `/proc/${pid}`),
    remove: async (p) => void m.delete(p),
  }
  return { sys, files: m }
}

const release = (w: string, r: string) => `${PATHS.workloads}/${w}/releases/${r}/ee.json`

function journalWith(entries: Record<string, { active: 'a' | 'b' | null; release?: string; port?: number }>): Journal {
  const j = emptyJournal()
  for (const [name, e] of Object.entries(entries)) {
    j.workloads[name] = {
      basePort: 4100,
      active: e.active,
      slots: e.active && e.release ? { [e.active]: { release: e.release, fingerprint: 'f', port: e.port ?? 4100 } } : {},
      staticRoot: null,
      lastError: null,
      failedFingerprint: null,
    }
  }
  return j
}

describe('watchdog targets: from the journal and the live release ee.json', () => {
  const node = { runtime: 'node', node: '22', start: ['node', 'build/index.js'] }

  it('watches the active slot of a workload whose live release declares a watchdog, on that slot port', async () => {
    const { sys } = memSys({
      [release('os', 'r1')]: JSON.stringify({ ...node, watchdog: { path: '/healthz' } }),
      [release('shop', 's1')]: JSON.stringify(node),
    })
    const j = journalWith({ os: { active: 'b', release: 'r1', port: 4101 }, shop: { active: 'a', release: 's1', port: 4102 }, idle: { active: null } })
    expect(await watchdogTargets(sys, j, new Map())).toEqual({
      targets: [{ workload: 'os', slot: 'b', unit: 'ee-os-b.service', port: 4101, release: 'r1', path: '/healthz', intervalMs: 30_000 }],
      errors: [],
    })
  })

  it('fails loudly (an error, not a skip) on a live release without a readable declaration', async () => {
    const { sys } = memSys({ [release('bad', 'b1')]: JSON.stringify({ ...node, watchdog: { path: 'nope' } }) })
    const j = journalWith({ gone: { active: 'a', release: 'g1' }, bad: { active: 'a', release: 'b1' } })
    const r = await watchdogTargets(sys, j, new Map())
    expect(r.targets).toEqual([])
    expect(r.errors).toHaveLength(2)
    expect(r.errors[0]).toContain('gone')
    expect(r.errors[0]).toContain('ee.json')
    expect(r.errors[1]).toContain('bad')
    expect(r.errors[1]).toContain('invalid')
  })

  it('an active slot with no slot record is an error', async () => {
    const j = journalWith({ os: { active: 'a' } })
    const r = await watchdogTargets(memSys().sys, j, new Map())
    expect(r.errors[0]).toContain('os')
  })

  it('reads each live release once (cached by workload and release)', async () => {
    const reads: string[] = []
    const { sys } = memSys({ [release('os', 'r1')]: JSON.stringify({ ...node, watchdog: { path: '/healthz' } }) })
    const counting = { ...sys, readFile: async (p: string) => (reads.push(p), sys.readFile(p)) }
    const cache = new Map()
    const j = journalWith({ os: { active: 'b', release: 'r1' } })
    await watchdogTargets(counting, j, cache)
    await watchdogTargets(counting, j, cache)
    expect(reads).toHaveLength(1)
  })
})

describe('watchdog holds: an install or upgrade in another process', () => {
  it('holds while the process that took the hold runs, and lets go after', async () => {
    const { sys, files } = memSys({}, [4242])
    let inside: string | null = null
    await holdWatchdog(sys, 'install', 4242, async () => {
      inside = (await watchdogHeld(sys, () => {})) ?? null
    })
    expect(inside).toContain('install')
    expect([...files.keys()].some((k) => k.includes('watchdog-hold'))).toBe(false)
    expect(await watchdogHeld(sys, () => {})).toBeNull()
  })

  it('lets go even when the held work throws', async () => {
    const { sys, files } = memSys({}, [7])
    await expect(holdWatchdog(sys, 'upgrade', 7, async () => Promise.reject(new Error('boom')))).rejects.toThrow('boom')
    expect([...files.keys()].some((k) => k.includes('watchdog-hold'))).toBe(false)
  })

  it('a hold left by a process that is gone is removed, loudly', async () => {
    const { sys, files } = memSys({ [watchdogHoldFile('install')]: JSON.stringify({ pid: 99, since: '2026-12-03T20:00:00.000Z' }) }, [])
    const logs: string[] = []
    expect(await watchdogHeld(sys, (l) => logs.push(l))).toBeNull()
    expect(logs.join('\n')).toContain('99')
    expect(files.has(watchdogHoldFile('install'))).toBe(false)
  })

  it('an unreadable hold file holds (and says why) rather than being ignored', async () => {
    const { sys } = memSys({ [watchdogHoldFile('upgrade')]: 'not json' }, [])
    expect(await watchdogHeld(sys, () => {})).toContain('unreadable')
  })
})

describe('httpProbe: the real probe', () => {
  let server: Server | null = null
  afterEach(async () => {
    await new Promise((r) => (server ? server.close(r) : r(null)))
    server = null
  })
  async function serve(handler: Parameters<typeof createServer>[1]): Promise<number> {
    server = createServer(handler)
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r))
    return (server.address() as AddressInfo).port
  }

  it('2xx is healthy', async () => {
    const port = await serve((_req, res) => res.writeHead(200).end('{"ok":true}'))
    expect(await httpProbe(port, '/healthz', 2000)).toEqual({ ok: true })
  })

  it('a 503 is a failure with its status and body as the reason', async () => {
    const port = await serve((_req, res) => res.writeHead(503).end('{"ok":false,"reason":"pool exhausted"}'))
    expect(await httpProbe(port, '/healthz', 2000)).toEqual({ ok: false, reason: 'HTTP 503: {"ok":false,"reason":"pool exhausted"}' })
  })

  it('a redirect is a failure (a health path answers itself)', async () => {
    const port = await serve((_req, res) => res.writeHead(302, { location: '/login' }).end())
    expect((await httpProbe(port, '/healthz', 2000)).ok).toBe(false)
  })

  it('no answer within the timeout is a failure, like a hung app', async () => {
    const port = await serve(() => {
      /* never answers */
    })
    const r = await httpProbe(port, '/healthz', 150)
    expect(r).toEqual({ ok: false, reason: 'no answer within 0.15s' })
    server!.closeAllConnections()
  })

  it('a refused connection is a failure', async () => {
    const port = await serve((_req, res) => res.end())
    await new Promise((r) => server!.close(r))
    server = null
    const r = await httpProbe(port, '/healthz', 2000)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toContain('connection failed')
  })
})
