import type { System } from './system.ts'
import { NAME } from './spec.ts'
import { unitName } from './units.ts'

/**
 * Per-app resource usage (wish 2e591a0e): memory and network bytes of the live slot's unit,
 * read from systemd (cgroup memory accounting + IPAccounting=yes, which renderUnit sets).
 * A metric ee cannot read is reported as unavailable with the reason, never as zero.
 * Network counters are systemd's: they count since the unit last started (a deploy or
 * restart resets them), so `since` travels with them.
 */

export type Metric = { available: true; bytes: number } | { available: false; reason: string }

export type AppUsage = {
  workload: string
  /** The unit measured, or null when nothing runs (static site, not deployed). */
  unit: string | null
  state: string | null
  /** When the unit last entered the active state (network counters count from here). */
  since: string | null
  memory: { current: Metric; peak: Metric }
  network: { ingress: Metric; egress: Metric }
  readAt: string
}

/** What the daemon knows about a workload's live slot. */
export type UsageTarget =
  | { kind: 'unknown' }
  | { kind: 'static' }
  | { kind: 'not-deployed' }
  | { kind: 'unit'; unit: string }

const PROPS = [
  'ActiveState',
  'ActiveEnterTimestamp',
  'MemoryCurrent',
  'MemoryPeak',
  'IPIngressBytes',
  'IPEgressBytes',
] as const
/** systemd prints UINT64_MAX for a counter it does not track. */
const UNSET = '18446744073709551615'

function parseShow(stdout: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of stdout.split('\n')) {
    const i = line.indexOf('=')
    if (i > 0) out[line.slice(0, i)] = line.slice(i + 1).trim()
  }
  return out
}

function metric(props: Record<string, string>, key: string, unsetReason: string): Metric {
  const v = props[key]
  if (v === undefined)
    return { available: false, reason: `systemd on this server does not report ${key}` }
  if (v === '' || v === '[not set]' || v === UNSET) return { available: false, reason: unsetReason }
  if (!/^\d+$/.test(v))
    return { available: false, reason: `systemd reported ${key}=${v}, not a byte count` }
  return { available: true, bytes: Number(v) }
}

function all(reason: string): AppUsage['memory'] & AppUsage['network'] {
  const m: Metric = { available: false, reason }
  return { current: m, peak: m, ingress: m, egress: m }
}

export async function readUsage(
  sys: System,
  workload: string,
  target: UsageTarget,
): Promise<AppUsage> {
  const readAt = sys.now().toISOString()
  const empty = (reason: string): AppUsage => {
    const m = all(reason)
    return {
      workload,
      unit: null,
      state: null,
      since: null,
      memory: { current: m.current, peak: m.peak },
      network: { ingress: m.ingress, egress: m.egress },
      readAt,
    }
  }
  if (target.kind === 'static')
    return empty(
      'a static site is served by the edge directly; it has no process of its own to measure',
    )
  if (target.kind === 'not-deployed') return empty('the app has no live release yet')
  if (target.kind === 'unknown') throw new Error(`readUsage: unknown workload ${workload}`)
  const r = await sys.run('systemctl', [
    'show',
    ...PROPS.map((p) => `--property=${p}`),
    target.unit,
  ])
  if (r.code !== 0) {
    const m = all(
      `systemctl show ${target.unit} failed: ${(r.stderr || r.stdout).trim() || `exit ${r.code}`}`,
    )
    return {
      workload,
      unit: target.unit,
      state: null,
      since: null,
      memory: { current: m.current, peak: m.peak },
      network: { ingress: m.ingress, egress: m.egress },
      readAt,
    }
  }
  const p = parseShow(r.stdout)
  const state = p.ActiveState ?? null
  const running = state === 'active' || state === 'reloading'
  const notRunning = `the unit is ${state ?? 'in an unknown state'}`
  const since =
    p.ActiveEnterTimestamp && p.ActiveEnterTimestamp !== 'n/a' ? p.ActiveEnterTimestamp : null
  return {
    workload,
    unit: target.unit,
    state,
    since,
    memory: {
      current: running
        ? metric(p, 'MemoryCurrent', 'memory accounting is off for this unit')
        : { available: false, reason: notRunning },
      peak: running
        ? metric(p, 'MemoryPeak', 'this systemd does not track peak memory (needs systemd 255+)')
        : { available: false, reason: notRunning },
    },
    network: {
      ingress: metric(
        p,
        'IPIngressBytes',
        'IP accounting is off for this unit (it turns on with the next deploy)',
      ),
      egress: metric(
        p,
        'IPEgressBytes',
        'IP accounting is off for this unit (it turns on with the next deploy)',
      ),
    },
    readAt,
  }
}

const USAGE_PATH = /^\/v1\/usage\/([^/]+)$/

/** `GET /v1/usage/<workload>` on the control API; null when the route is not this one. */
export async function usageRoute(
  sys: System,
  route: string,
  target: (workload: string) => Promise<UsageTarget>,
): Promise<{ status: number; data: unknown } | null> {
  const [method, path] = route.split(' ')
  const m = USAGE_PATH.exec(path ?? '')
  if (!m) return null
  if (method !== 'GET')
    return {
      status: 405,
      data: {
        type: 'urn:ee:method_not_allowed',
        title: 'method not allowed',
        detail: `${method} ${path}`,
      },
    }
  const name = m[1]!
  if (!NAME.test(name))
    return {
      status: 400,
      data: { type: 'urn:ee:bad_request', title: 'bad workload name', detail: name },
    }
  const t = await target(name)
  if (t.kind === 'unknown')
    return {
      status: 404,
      data: {
        type: 'urn:ee:not_found',
        title: 'no such app',
        detail: `this server runs no workload named ${name}`,
      },
    }
  return { status: 200, data: { usage: await readUsage(sys, name, t) } }
}

/** The live slot's unit for a workload, from the desired workloads and ee's journal. */
export function usageTarget(
  name: string,
  workloads: { name: string }[],
  journal: {
    workloads: Record<string, { active: 'a' | 'b' | null; staticRoot: string | null } | undefined>
  },
): UsageTarget {
  if (!workloads.some((w) => w.name === name)) return { kind: 'unknown' }
  const j = journal.workloads[name]
  if (j?.active) return { kind: 'unit', unit: unitName(name, j.active) }
  if (j?.staticRoot) return { kind: 'static' }
  return { kind: 'not-deployed' }
}
