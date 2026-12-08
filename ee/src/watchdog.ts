import type { Journal } from './journal.ts'
import type { RunResult, System } from './system.ts'
import { request } from 'node:http'
import { z } from 'zod'
import { PATHS } from './paths.ts'
import { appContractSchema, type AppContract } from './spec.ts'
import { unitName, type Slot } from './units.ts'

/**
 * The liveness watchdog (plan/incident-2026-12-03-cerberus-pool-exhaustion.md step 9).
 *
 * systemd restarts a process that exits, not one that hangs: in that incident ee-os-b stayed
 * "active (running)" for two hours while every request hung. So ee GETs the live slot of every
 * workload whose live release declares `watchdog` in its ee.json (spec.ts) — its own port, its
 * own path — once per declared interval. A probe fails on anything but a 2xx, and on no answer
 * within 5 s. After 3 failures in a row ee restarts that slot's unit, journals why, and leaves
 * it alone for a grace period so it can boot.
 *
 * No restart loop: a slot that fails again within 10 minutes of a watchdog restart is reported
 * loudly and the next restart is held off, doubling with every quick repeat (2, 4, 8, 16, then
 * 30 minutes at most). A slot that answers during the hold is not restarted.
 *
 * Never against the installer: while ee applies a change (a deploy switches slots inside its
 * queue), an update or a restore runs, or an install/upgrade in another process holds the
 * watchdog (holdWatchdog), nothing is probed or restarted. The restart itself runs in ee's
 * queue and first checks that the slot it judged is still the live one.
 */

export const WATCHDOG_LIMITS = {
  /** Failures in a row that restart the slot. */
  failures: 3,
  /** A probe with no answer by then failed (a hung app). */
  probeTimeoutMs: 5_000,
  /** No probes for this long after a restart: the slot boots (preStart runs migrations). */
  graceMs: 90_000,
  /** Failing again this soon after a watchdog restart is a repeat: back off. */
  flapWindowMs: 10 * 60_000,
  /** The first hold after a quick repeat; doubles with every further one. */
  backoffBaseMs: 2 * 60_000,
  backoffCapMs: 30 * 60_000,
} as const

/** How often the daemon runs a watchdog step (each workload is probed on its own interval). */
export const WATCHDOG_TICK_MS = 5_000

export type WatchdogTarget = {
  workload: string
  slot: Slot
  unit: string
  port: number
  release: string
  path: string
  intervalMs: number
}

export type ProbeResult = { ok: true } | { ok: false; reason: string }

export type WatchdogDeps = {
  now(): number
  /** The slots to watch now, and the workloads whose declaration could not be read. */
  targets(): Promise<{ targets: WatchdogTarget[]; errors: string[] }>
  probe(port: number, path: string, timeoutMs: number): Promise<ProbeResult>
  run(cmd: string, args: string[]): Promise<RunResult>
  /** Why the watchdog must stay out of the way now (a switch, install, update, restore), or null. */
  busy(): Promise<string | null>
  /** ee's one queue: the restart never overlaps a deploy. */
  exclusive<T>(fn: () => Promise<T>): Promise<T>
  record(type: string, workload: string, message: string, data: Record<string, unknown>): Promise<void>
  /** Loud lines for ee.service's log. */
  log(line: string): void
}

type Failure = { at: string; reason: string }

type SlotWatch = {
  /** unit@release: a deploy (new slot or release) starts the watch afresh. */
  key: string
  failures: Failure[]
  nextProbeAt: number
  lastRestartAt: number | null
  /** Quick repeats in a row since the last restart that held. */
  streak: number
  /** A restart is decided; it happens at this time unless the slot answers first. */
  restartDueAt: number | null
}

const MAX_KEPT_FAILURES = 10
const minutes = (ms: number) => `${Math.round((ms / 60_000) * 10) / 10} min`

export class Watchdog {
  private readonly state = new Map<string, SlotWatch>()
  private running = false
  private pausedFor: string | null = null
  private reported = new Set<string>()

  constructor(private readonly d: WatchdogDeps) {}

  /** One pass: probe every slot whose interval is up. A pass still running is not started again. */
  async step(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      const busy = await this.d.busy()
      if (busy) {
        if (this.pausedFor !== busy) this.d.log(`watchdog: paused — ${busy}`)
        this.pausedFor = busy
        return
      }
      if (this.pausedFor) this.d.log('watchdog: resumed')
      this.pausedFor = null

      const { targets, errors } = await this.d.targets()
      for (const e of errors) if (!this.reported.has(e)) this.d.log(`✗ watchdog: ${e}`)
      this.reported = new Set(errors)
      const watched = new Set(targets.map((t) => t.workload))
      for (const name of [...this.state.keys()]) if (!watched.has(name)) this.state.delete(name)

      const results = await Promise.allSettled(targets.map((t) => this.check(t)))
      for (const r of results) if (r.status === 'rejected') this.d.log(`✗ watchdog: ${(r.reason as Error)?.message ?? String(r.reason)}`)
    } finally {
      this.running = false
    }
  }

  private async check(t: WatchdogTarget): Promise<void> {
    const key = `${t.unit}@${t.release}`
    let s = this.state.get(t.workload)
    if (!s || s.key !== key) {
      s = { key, failures: [], nextProbeAt: this.d.now(), lastRestartAt: null, streak: 0, restartDueAt: null }
      this.state.set(t.workload, s)
    }
    if (this.d.now() < s.nextProbeAt) return

    const r = await this.d.probe(t.port, t.path, WATCHDOG_LIMITS.probeTimeoutMs)
    const at = this.d.now()
    s.nextProbeAt = at + t.intervalMs
    if (r.ok) {
      if (s.restartDueAt !== null) this.d.log(`watchdog: ${t.unit} answers GET ${t.path} again; the held restart is cancelled`)
      s.failures = []
      s.restartDueAt = null
      return
    }
    s.failures.push({ at: new Date(at).toISOString(), reason: r.reason })
    if (s.failures.length > MAX_KEPT_FAILURES) s.failures.splice(0, s.failures.length - MAX_KEPT_FAILURES)
    if (s.failures.length < WATCHDOG_LIMITS.failures) return

    if (s.restartDueAt === null) {
      const quick = s.lastRestartAt !== null && at - s.lastRestartAt < WATCHDOG_LIMITS.flapWindowMs
      if (!quick) {
        s.streak = 0
        s.restartDueAt = at
      } else {
        s.streak++
        const holdMs = Math.min(WATCHDOG_LIMITS.backoffCapMs, WATCHDOG_LIMITS.backoffBaseMs * 2 ** (s.streak - 1))
        s.restartDueAt = at + holdMs
        const message =
          `${t.unit} failed GET ${t.path} ${s.failures.length} times in a row again, ${minutes(at - s.lastRestartAt!)} after the watchdog restarted it ` +
          `(last: ${r.reason}); the next restart is held off for ${minutes(holdMs)} — restarting does not fix it, look at its log`
        this.d.log(`✗ watchdog: ${message}`)
        await this.d.record('workload.watchdog_backoff', t.workload, message, {
          unit: t.unit,
          slot: t.slot,
          release: t.release,
          path: t.path,
          streak: s.streak,
          holdMs,
          failures: [...s.failures],
        })
      }
    }
    if (at >= s.restartDueAt) await this.restart(t, s)
  }

  private async restart(t: WatchdogTarget, s: SlotWatch): Promise<void> {
    const result = await this.d.exclusive(async () => {
      // A deploy may have run first in the queue: restart only the slot that was judged.
      const { targets } = await this.d.targets()
      if (!targets.some((x) => x.workload === t.workload && x.unit === t.unit && x.release === t.release)) return null
      return this.d.run('systemctl', ['restart', t.unit])
    })
    if (result === null) {
      this.state.delete(t.workload)
      return
    }
    const at = this.d.now()
    const failures = s.failures
    s.failures = []
    s.restartDueAt = null
    s.lastRestartAt = at
    s.nextProbeAt = at + WATCHDOG_LIMITS.graceMs
    const last = failures.at(-1)?.reason ?? 'unknown'
    const data = { unit: t.unit, slot: t.slot, release: t.release, path: t.path, streak: s.streak, failures }
    if (result.code === 0) {
      const message = `restarted ${t.unit}: GET ${t.path} failed ${failures.length} times in a row (last: ${last})`
      this.d.log(`watchdog: ${message}`)
      await this.d.record('workload.watchdog_restarted', t.workload, message, data)
    } else {
      const why = result.stderr.trim() || `systemctl exit ${result.code}`
      const message = `could not restart ${t.unit} after GET ${t.path} failed ${failures.length} times in a row (last: ${last}): ${why}`
      this.d.log(`✗ watchdog: ${message}`)
      await this.d.record('workload.watchdog_restart_failed', t.workload, message, data)
    }
  }
}

/**
 * GET http://127.0.0.1:<port><path>: healthy on a 2xx only (a health path answers itself; a
 * redirect is a misdeclared path). The reason names the status and the start of the body
 * (the app's own `reason`), or the timeout, or the connection error.
 */
export function httpProbe(port: number, path: string, timeoutMs: number): Promise<ProbeResult> {
  return new Promise((resolve) => {
    let done = false
    const finish = (r: ProbeResult) => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve(r)
    }
    const req = request({ host: '127.0.0.1', port, path, method: 'GET', headers: { 'user-agent': 'ee-watchdog' } }, (res) => {
      const code = res.statusCode ?? 0
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (chunk: string) => {
        if (body.length < 300) body += chunk
      })
      res.on('end', () => {
        if (code >= 200 && code < 300) return finish({ ok: true })
        const text = body.replace(/\s+/g, ' ').trim().slice(0, 200)
        finish({ ok: false, reason: `HTTP ${code}${text ? `: ${text}` : ''}` })
      })
      res.on('error', (err) => finish({ ok: false, reason: `the answer broke off: ${err.message}` }))
    })
    const timer = setTimeout(() => {
      finish({ ok: false, reason: `no answer within ${timeoutMs / 1000}s` })
      req.destroy()
    }, timeoutMs)
    req.on('error', (err) => finish({ ok: false, reason: `connection failed: ${err.message}` }))
    req.end()
  })
}

/** A live release's declaration: read once per workload and release (a release never changes). */
export type ContractCache = Map<string, { contract: AppContract } | { error: string }>

/**
 * The slots to watch: the active slot of every workload in the journal whose live release
 * declares `watchdog`. A live release whose ee.json cannot be read is an error, not a skip.
 */
export async function watchdogTargets(
  sys: Pick<System, 'readFile'>,
  journal: Journal,
  cache: ContractCache,
): Promise<{ targets: WatchdogTarget[]; errors: string[] }> {
  const targets: WatchdogTarget[] = []
  const errors: string[] = []
  for (const [name, entry] of Object.entries(journal.workloads)) {
    if (!entry.active) continue
    const live = entry.slots[entry.active]
    if (!live) {
      errors.push(`${name}: slot ${entry.active} is active but ee has no record of it; nothing to watch`)
      continue
    }
    const key = `${name}@${live.release}`
    let got = cache.get(key)
    if (!got) {
      got = await readDeclaration(sys, name, live.release)
      cache.set(key, got)
    }
    if ('error' in got) {
      errors.push(got.error)
      continue
    }
    const w = got.contract.watchdog
    if (!w) continue
    targets.push({
      workload: name,
      slot: entry.active,
      unit: unitName(name, entry.active),
      port: live.port,
      release: live.release,
      path: w.path,
      intervalMs: w.intervalSeconds * 1000,
    })
  }
  return { targets, errors }
}

async function readDeclaration(sys: Pick<System, 'readFile'>, name: string, release: string): Promise<{ contract: AppContract } | { error: string }> {
  const file = `${PATHS.workloads}/${name}/releases/${release}/ee.json`
  const raw = await sys.readFile(file)
  if (raw === null) return { error: `${name}: the live release ${release} has no ee.json (${file}); it cannot be watched` }
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch (err) {
    return { error: `${name}: ${file} is not JSON (${(err as Error).message}); it cannot be watched` }
  }
  const parsed = appContractSchema.safeParse(json)
  if (!parsed.success) return { error: `${name}: ${file} is invalid: ${parsed.error.message}` }
  return { contract: parsed.data }
}

/**
 * Installs and CLI upgrades run in their own process (install.sh → `ee bootstrap`, `ee upgrade`),
 * beside the daemon, and switch slots without its queue: they hold the watchdog with a file
 * naming their pid. A hold whose process is gone (killed mid-install) is removed, loudly.
 */
export const WATCHDOG_HOLDS = ['install', 'upgrade'] as const
export type WatchdogHold = (typeof WATCHDOG_HOLDS)[number]

export const watchdogHoldFile = (name: WatchdogHold): string => `${PATHS.root}/watchdog-hold-${name}.json`

const holdSchema = z.object({ pid: z.number().int().positive(), since: z.string() }).strict()

export async function holdWatchdog<T>(
  sys: Pick<System, 'writeFile' | 'remove'>,
  name: WatchdogHold,
  pid: number,
  fn: () => Promise<T>,
): Promise<T> {
  await sys.writeFile(watchdogHoldFile(name), JSON.stringify({ pid, since: new Date().toISOString() }) + '\n', 0o600)
  try {
    return await fn()
  } finally {
    await sys.remove(watchdogHoldFile(name))
  }
}

/** Is `pid` this process (`selfPid`) or one it was started by, at any distance (PPid in /proc/<pid>/status)? */
async function isSelfOrParent(sys: Pick<System, 'readFile'>, pid: number, selfPid: number): Promise<boolean> {
  const seen = new Set<number>()
  for (let p = selfPid; p > 1 && !seen.has(p); ) {
    if (p === pid) return true
    seen.add(p)
    const parent = /^PPid:\s*(\d+)$/m.exec((await sys.readFile(`/proc/${p}/status`)) ?? '')
    if (!parent) return false
    p = Number(parent[1])
  }
  return false
}

/**
 * Why the watchdog is held by another process, or null. The same hold keeps the daemon's
 * reconcile out of the way (daemon.ts Ee.reconcile): an installer switching slots beside the
 * daemon must not have them restarted under it. `selfPid` is the caller's own pid: the
 * installer reconciles inside its own hold, and inside that of the update that started it
 * (`ee upgrade` → sh install.sh → `ee bootstrap`). That is read from the process tree, not passed
 * along: the update is run by the ee installed before this one.
 */
export async function watchdogHeld(
  sys: Pick<System, 'readFile' | 'exists' | 'remove'>,
  log: (line: string) => void,
  selfPid?: number,
): Promise<string | null> {
  for (const name of WATCHDOG_HOLDS) {
    const file = watchdogHoldFile(name)
    const raw = await sys.readFile(file)
    if (raw === null) continue
    let hold: z.infer<typeof holdSchema>
    try {
      hold = holdSchema.parse(JSON.parse(raw))
    } catch (err) {
      // Never guess: an unreadable hold keeps the watchdog out of the way and says so.
      return `${file} is unreadable (${(err as Error).message.split('\n')[0]}); remove it once no install or upgrade runs`
    }
    if (selfPid !== undefined && (await isSelfOrParent(sys, hold.pid, selfPid))) continue
    if (await sys.exists(`/proc/${hold.pid}`)) return `an ${name} is running (pid ${hold.pid}, since ${hold.since})`
    log(`✗ watchdog: removing ${file}: its ${name} (pid ${hold.pid}, since ${hold.since}) is no longer running`)
    await sys.remove(file)
  }
  return null
}
