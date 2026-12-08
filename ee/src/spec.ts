import { z } from 'zod'
import { CAPABILITY_NAMES } from './capabilities.ts'

/**
 * The contract (plan/phase-substrate.md §3.2–3.3, D6, D14, D16).
 *
 * Two documents, deliberately separate:
 * - `Workload` lives in the company repo: WHERE it runs, WHICH revision, WITH WHAT.
 * - `AppContract` (`ee.json`) travels with the code: HOW to build and run it, and
 *   what it needs from the catalog.
 *
 * Neither schema has a field that could weaken the sandbox (§3.5): no user,
 * no capabilities, no host paths, no privileged mode. Unknown keys are
 * rejected (`strict`), so nothing can be smuggled in. The one exception is
 * `ports` (plan/video-calls.md §4, owner decision 2): a SYSTEM workload may
 * open host ports, and only the company's LiveKit ports (hostPortAllowlist,
 * enforced by the company repo, which holds the settings).
 */

export const NAME = /^[a-z][a-z0-9-]{1,30}$/
const ENV_KEY = /^[A-Z_][A-Z0-9_]*$/
const SHA256 = /^[0-9a-f]{64}$/
const GIT_REV = /^[0-9a-f]{40}$/
export const HOSTNAME = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/

/** pg_cron/pg_net and hosted apps reach eigenEnterprise here, whichever slot is live. */
export const OS_INTERNAL_PORT = 4000
/** Injected into every workload as EE_API_URL: the platform API, on the box, no TLS hop. */
export const EE_API_URL = `http://127.0.0.1:${OS_INTERNAL_PORT}`

/** Environment keys ee itself owns; a spec may not set them. */
export const RESERVED_ENV = [
  'PORT',
  'HOST',
  'NODE_ENV',
  'EE_WORKLOAD',
  'EE_STATE_DIR',
  'EE_API_URL',
] as const

const envRecord = z
  .record(z.string().regex(ENV_KEY), z.string().max(4096))
  .refine((env) => !Object.keys(env).some((k) => (RESERVED_ENV as readonly string[]).includes(k)), {
    message: `env may not set reserved keys: ${RESERVED_ENV.join(', ')}`,
  })

export const releaseSource = z
  .object({
    kind: z.literal('release'),
    /** Absolute path to a release tarball on the box (installed or downloaded by ee). */
    tarball: z.string().startsWith('/'),
    sha256: z.string().regex(SHA256),
  })
  .strict()

export const gitSource = z
  .object({
    kind: z.literal('git'),
    /** Local bare mirror under the company repo's sources/ (ee reads only local git, D12). */
    mirror: z.string().regex(/^sources\/[a-z0-9][a-z0-9._-]*\.git$/),
    ref: z.string().min(1).max(200),
    /** Pinned commit. Every deploy pins one, so every deploy is a commit (D4). */
    rev: z.string().regex(GIT_REV),
  })
  .strict()

/**
 * LiveKit's media ports (ICE/TCP fallback, UDP mux), a company setting
 * (settings.rtcPorts, `ee bootstrap --rtc-ports`). Self-hosted: 7881/7882.
 * A hosted box behind a shared-IP router gets its own pair in 20000–29999
 * (the same number on the host and in the VM).
 */
export const DEFAULT_RTC_PORTS = { tcp: 7881, udp: 7882 } as const
export const HOSTED_RTC_PORT_RANGE = { min: 20000, max: 29999 } as const

export const rtcPortsSchema = z
  .object({ tcp: z.number().int(), udp: z.number().int() })
  .strict()
  .refine(
    (p) =>
      (p.tcp === DEFAULT_RTC_PORTS.tcp && p.udp === DEFAULT_RTC_PORTS.udp) ||
      (p.tcp !== p.udp && [p.tcp, p.udp].every((n) => n >= HOSTED_RTC_PORT_RANGE.min && n <= HOSTED_RTC_PORT_RANGE.max)),
    {
      message: `rtc ports must be ${DEFAULT_RTC_PORTS.tcp}/tcp + ${DEFAULT_RTC_PORTS.udp}/udp, or two different ports in ${HOSTED_RTC_PORT_RANGE.min}–${HOSTED_RTC_PORT_RANGE.max}`,
    },
  )

export type RtcPorts = z.infer<typeof rtcPortsSchema>

/**
 * The only host ports a workload can ever open: exactly the company's LiveKit
 * media ports. Everything else reaches a workload through Caddy.
 */
export function hostPortAllowlist(rtc: RtcPorts): HostPort[] {
  return [
    { port: rtc.tcp, proto: 'tcp' },
    { port: rtc.udp, proto: 'udp' },
  ]
}

/** Host ports not on the company's allow-list, in plain words (empty = all allowed). */
export function hostPortViolations(workloads: Workload[], allowlist: HostPort[]): string[] {
  const out: string[] = []
  for (const w of workloads) {
    for (const p of w.ports ?? []) {
      if (!allowlist.some((a) => a.port === p.port && a.proto === p.proto)) {
        out.push(`${w.name}: ${hostPortKey(p)} is not on the host-port allow-list (${allowlist.map(hostPortKey).join(', ')})`)
      }
    }
  }
  return out
}

export const hostPortSchema = z
  .object({
    port: z.number().int().min(1).max(65535),
    proto: z.enum(['tcp', 'udp']),
  })
  .strict()

export type HostPort = z.infer<typeof hostPortSchema>

const hostPortKey = (p: HostPort) => `${p.proto}/${p.port}`

export const workloadSchema = z
  .object({
    name: z.string().regex(NAME),
    tier: z.enum(['system', 'module', 'app']),
    /**
     * Host ports this workload binds on every interface (system tier only, allow-listed).
     * Optional, not defaulted: a workload without ports serializes as before, so its
     * deploy fingerprint does not change.
     */
    ports: z.array(hostPortSchema).max(2).optional(),
    source: z.discriminatedUnion('kind', [releaseSource, gitSource]),
    env: envRecord.default({}),
    /** Secret NAMES only; values live in ee's encrypted store (D9). */
    secrets: z.array(z.string().regex(ENV_KEY)).default([]),
    resources: z
      .object({
        memoryMb: z.number().int().min(64).max(65536),
        cpuPercent: z.number().int().min(10).max(800),
      })
      .strict()
      .default({ memoryMb: 512, cpuPercent: 100 }),
    deploy: z.object({ auto: z.boolean() }).strict().default({ auto: false }),
    /**
     * The build contract when the app's repo has no ee.json: written by the
     * owner (the dashboard's form) into the company repo, never into the app's
     * repo. ee writes it into the release as ee.json; it wins over the repo's.
     */
    contract: z.lazy(() => appContractSchema).optional(),
    /**
     * A vibe-coded module (plan/phase-upgrades-u2.md §5, modules.ts): the receipted
     * manifest and the hub's receipt it runs under, and whether it should run.
     * Only on a `module` workload named mod-<id>; ee checks the receipt again on
     * every reconcile, so a tampered file here stops the module, never widens it.
     */
    module: z.lazy(() => moduleFieldSchema).optional(),
  })
  .strict()
  .superRefine((w, ctx) => {
    if (w.module) {
      if (w.tier !== 'module') ctx.addIssue({ code: 'custom', path: ['module'], message: `only module workloads carry a module (${w.name} is ${w.tier})` })
      if (w.name !== `mod-${w.module.id}`) ctx.addIssue({ code: 'custom', path: ['name'], message: `a module workload is named mod-${w.module.id}, not ${w.name}` })
      if (w.source.kind !== 'release') ctx.addIssue({ code: 'custom', path: ['source'], message: 'a module runs from its receipted bundle (a release source)' })
      if (Object.keys(w.env).length > 0) ctx.addIssue({ code: 'custom', path: ['env'], message: 'a module gets exactly the module env (modules.ts), never workload env' })
      if (!w.contract) ctx.addIssue({ code: 'custom', path: ['contract'], message: 'a module workload carries the contract derived from its manifest' })
    }
    const ports = w.ports ?? []
    if (ports.length > 0 && w.tier !== 'system') {
      ctx.addIssue({ code: 'custom', path: ['ports'], message: `only system workloads may open host ports (${w.name} is ${w.tier})` })
    }
    const seen = new Set<string>()
    for (const p of ports) {
      const key = hostPortKey(p)
      if (seen.has(key)) ctx.addIssue({ code: 'custom', path: ['ports'], message: `${key} is listed twice` })
      seen.add(key)
    }
  })

export type Workload = z.infer<typeof workloadSchema>

/**
 * The `module` field of a module workload. The manifest and receipt stay plain
 * objects here (as the kernel sent them): modules.ts checks them with the U2
 * contract files on every POST and every reconcile.
 */
export const moduleFieldSchema = z
  .object({
    id: z.string().min(2).max(24).regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/),
    version: z.string().regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/),
    commit: z.string().regex(GIT_REV),
    manifest: z.record(z.string(), z.unknown()),
    receipt: z.record(z.string(), z.unknown()),
    desired: z.enum(['running', 'stopped']),
    /** Why it is stopped (a person's off, or the kernel switching a failing module off); null while it should run. */
    stopReason: z.enum(['person', 'failed']).nullable().default(null),
    /** The sentence a person reads about the stop; null while it should run. */
    sentence: z.string().min(1).max(300).nullable().default(null),
  })
  .strict()
  .superRefine((m, ctx) => {
    if (m.desired === 'running' && (m.stopReason !== null || m.sentence !== null)) {
      ctx.addIssue({ code: 'custom', message: 'a module that should run has no stop reason' })
    }
    if (m.desired === 'stopped' && (m.stopReason === null || m.sentence === null)) {
      ctx.addIssue({ code: 'custom', message: 'a stopped module says why (stopReason and sentence)' })
    }
  })
export type ModuleField = z.infer<typeof moduleFieldSchema>

/** Host ports held by more than one workload, in plain words (empty = no collision). */
export function hostPortCollisions(workloads: Workload[]): string[] {
  const holder = new Map<string, string>()
  const collisions: string[] = []
  for (const w of workloads) {
    for (const p of w.ports ?? []) {
      const key = hostPortKey(p)
      const other = holder.get(key)
      if (other) collisions.push(`${key} is held by both ${other} and ${w.name}`)
      else holder.set(key, w.name)
    }
  }
  return collisions
}
export type WorkloadInput = z.input<typeof workloadSchema>

/** A binary's program: ./ then a plain relative path (no PATH lookup, no absolute path). */
const BINARY_PROGRAM = /^\.\/[A-Za-z0-9._/-]+$/

/** argv, never a shell string: nothing is ever interpreted by a shell. */
const argv = z.array(z.string().min(1).max(1024)).min(1).max(64)

export const appContractSchema = z
  .object({
    /**
     * node: a Node app on the pinned runtime. static: files Caddy serves.
     * binary: a static executable shipped in the release (system workloads only,
     * e.g. livekit-server) — no runtime, no build.
     */
    runtime: z.enum(['node', 'static', 'binary']),
    /** Major version for the node runtime. */
    node: z.string().regex(/^\d{2}$/).optional(),
    /** Build steps, each an argv run with the runtime on PATH, inside the release dir. */
    build: z.array(argv).max(16).default([]),
    /** node: the start argv (e.g. ["node", "build/index.js"]). binary: ["./program", ...args], relative to the release. */
    start: argv.optional(),
    /** Steps run before each start (e.g. migrations), as argv. */
    preStart: z.array(argv).max(16).default([]),
    /** static: directory (relative to the release) Caddy serves. */
    staticDir: z.string().regex(/^[a-zA-Z0-9._/-]+$/).optional(),
    health: z.string().startsWith('/').default('/'),
    /**
     * Optional liveness watchdog (watchdog.ts): ee GETs this path on the live slot every
     * intervalSeconds and restarts the slot after 3 failures in a row (a hung process that
     * systemd still sees as running). Opt-in: only an app whose path answers for real
     * liveness (e.g. a DB pool check) declares one.
     */
    watchdog: z
      .object({
        path: z
          .string()
          .max(200)
          .regex(/^\/[A-Za-z0-9._~/-]*$/, 'a plain absolute path: no query, no whitespace')
          .refine((p) => !p.split('/').some((s) => s === '.' || s === '..'), 'no . or .. segments'),
        intervalSeconds: z.number().int().min(5).max(3600).default(30),
      })
      .strict()
      .optional(),
    /** node: an extra env name the app reads its port from (ee always sets PORT too). */
    portEnv: z.string().regex(ENV_KEY).optional(),
    services: z.array(z.string()).default([]),
    capabilities: z.array(z.string()).default([]),
  })
  .strict()
  .superRefine((c, ctx) => {
    if (c.runtime === 'node' && !c.start) {
      ctx.addIssue({ code: 'custom', message: 'runtime "node" requires "start"' })
    }
    if (c.runtime === 'node' && !c.node) {
      ctx.addIssue({ code: 'custom', message: 'runtime "node" requires "node" (major version)' })
    }
    if (c.portEnv && c.portEnv !== 'PORT' && (RESERVED_ENV as readonly string[]).includes(c.portEnv)) {
      ctx.addIssue({ code: 'custom', message: `portEnv may not be ${c.portEnv}` })
    }
    if (c.runtime === 'static' && !c.staticDir) {
      ctx.addIssue({ code: 'custom', message: 'runtime "static" requires "staticDir"' })
    }
    if (c.runtime === 'static' && c.watchdog) {
      ctx.addIssue({ code: 'custom', path: ['watchdog'], message: 'runtime "static" has no process to watch: drop "watchdog"' })
    }
    if (c.runtime === 'binary') {
      const program = c.start?.[0]
      if (!program) ctx.addIssue({ code: 'custom', message: 'runtime "binary" requires "start"' })
      else if (!BINARY_PROGRAM.test(program) || program.split('/').includes('..')) {
        ctx.addIssue({ code: 'custom', message: `runtime "binary": start[0] must be ./<path> inside the release (got ${program})` })
      }
      if (c.node) ctx.addIssue({ code: 'custom', message: 'runtime "binary" has no "node"' })
      if (c.build.length > 0) ctx.addIssue({ code: 'custom', message: 'runtime "binary" has no build steps (ship the built binary)' })
      if (c.preStart.length > 0) ctx.addIssue({ code: 'custom', message: 'runtime "binary" has no preStart steps' })
      if (c.staticDir) ctx.addIssue({ code: 'custom', message: 'runtime "binary" has no "staticDir"' })
    }
  })

export type AppContract = z.infer<typeof appContractSchema>

export const routeSchema = z
  .object({
    host: z.string().regex(HOSTNAME),
    workload: z.string().regex(NAME),
    /**
     * Optional path allowlist (Caddy path matchers, e.g. "/s/*"). When set, every
     * other path on this host is a 404 at the edge — used to give eigenEnterprise's
     * public host only its public surface (§3.7).
     */
    allowPaths: z.array(z.string().startsWith('/')).optional(),
    /** Optional rewrite of "/" (e.g. to the website home page). */
    rootRewrite: z.string().startsWith('/').optional(),
    /**
     * The company's choice for a website or app host: also answer unencrypted. Written only when on
     * (absent = port 80 redirects to https), so an ee from before the key still reads every other file.
     */
    allowHttp: z.literal(true).optional(),
  })
  .strict()

export const routesSchema = z.array(routeSchema).superRefine((routes, ctx) => {
  const seen = new Set<string>()
  for (const r of routes) {
    if (seen.has(r.host)) ctx.addIssue({ code: 'custom', message: `duplicate host: ${r.host}` })
    seen.add(r.host)
    if (r.allowHttp && !mayAllowHttp(r)) ctx.addIssue({ code: 'custom', message: `${r.host} is always encrypted: only a website or an app may answer on http` })
  }
})

/** Sign-in and company data (the console: os without a path allowlist) and calls are never served unencrypted. */
export function mayAllowHttp(r: { workload: string; allowPaths?: string[] }): boolean {
  if (r.workload === 'livekit') return false
  return r.workload !== 'os' || r.allowPaths !== undefined
}

export type Route = z.infer<typeof routeSchema>

/**
 * The catalog (§3.3): the ONLY environment an app runs in. What it declares
 * and the catalog lacks is a gap, and a gap is an eigen change (D16).
 */
export const CATALOG = {
  /** What apps (and modules) may run on. */
  runtimes: { node: ["22"] as string[], static: [] as string[] },
  /** Runtimes only system workloads (seeded by ee itself) may use. */
  systemRuntimes: ['binary'] as string[],
  services: ['postgres', 'kernel', 'files'],
  /** Installed on every server by install.sh (capabilities.ts). */
  capabilities: CAPABILITY_NAMES as string[],
} as const

export type Tier = Workload['tier']

export class CatalogGapError extends Error {
  readonly code = 'catalog_gap'
  constructor(readonly missing: string[]) {
    super(
      `catalog_gap: eigen doesn't provide ${missing.join(', ')}. ` +
        'Apps run only on the catalog; this gap is eigen work (plan/phase-substrate.md D16).',
    )
  }
}

/** Throws CatalogGapError naming every entry the catalog lacks for a workload of this tier. */
export function assertInCatalog(contract: AppContract, tier: Tier): void {
  const missing: string[] = []
  if (CATALOG.systemRuntimes.includes(contract.runtime) && tier !== 'system') {
    missing.push(`runtime ${contract.runtime} (system workloads only)`)
  }
  if (contract.runtime === 'node' && contract.node && !CATALOG.runtimes.node.includes(contract.node)) {
    missing.push(`runtime node@${contract.node}`)
  }
  for (const s of contract.services) {
    if (!(CATALOG.services as readonly string[]).includes(s)) missing.push(`service ${s}`)
  }
  for (const c of contract.capabilities) {
    if (!(CATALOG.capabilities as readonly string[]).includes(c)) missing.push(`capability ${c}`)
  }
  if (missing.length > 0) throw new CatalogGapError(missing)
}
