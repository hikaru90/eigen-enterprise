import type { CompanyRepo, DesiredState } from './company-repo.ts'
import { createHash, randomUUID } from 'node:crypto'
import { renderCaddyConfig, type CaddyInput, type Upstream } from './caddy.ts'
import { assertCapabilitiesInstalled } from './capabilities.ts'
import { DeployRun, secretValues } from './deploys.ts'
import { saveJournal, workloadEntry, type EeEvent, type Journal } from './journal.ts'
import { LIVEKIT_INTERNAL_PORT, LIVEKIT_WORKLOAD, linkedEnv, type LinkState } from './livekit.ts'
import { isModuleWorkload, reconcileModules, type EgressControl } from './modules.ts'
import { CONTROL_GROUP, PATHS } from './paths.ts'
import { generateSecret, renderEnvFile, type SecretMap } from './secrets.ts'
import {
  OS_INTERNAL_PORT,
  appContractSchema,
  assertInCatalog,
  type AppContract,
  type Workload,
} from './spec.ts'
import { mustRun, type RunResult, type System } from './system.ts'
import { renderUnit, unitName, type Slot } from './units.ts'

/**
 * The reconciler (§3.2, §3.4): converge the box to the company repo's HEAD.
 * Level-triggered and idempotent — a crash at any point converges on the next pass.
 */

export type SecretAccess = {
  all(): SecretMap
  set(workload: string, name: string, value: string): Promise<void>
}

export type ReconcileContext = {
  sys: System
  repo: Pick<CompanyRepo, "read">
  journal: Journal
  secrets: SecretAccess
  /** Health-gate deadline per candidate. */
  healthTimeoutMs?: number
  /** Collects deploys that failed while an older release kept serving (reported, not fatal to the edge). */
  deployFailures?: string[]
  /**
   * Loads the edge rendered from desired state. The daemon passes its own, which
   * adds the active Drive app previews (in memory, never in the repo); default: applyEdge.
   */
  edge?: (input: CaddyInput) => Promise<void>
  /** ee's egress proxy for modules with approved hosts (egress.ts; the daemon's own). */
  egress?: EgressControl
}

/** Lazily started deploy record for one workload in one pass (a no-op pass records nothing). */
export type DeployHandle = () => DeployRun

/** A failure already recorded (event + deploy record): the pass reports it, never records it again. */
class ReportedError extends Error {}

export type PreparedRelease = { id: string; dir: string; contract: AppContract }

export { OS_INTERNAL_PORT }

const sha = (s: string) => createHash('sha256').update(s).digest('hex')

export function emit(j: Journal, sys: System, type: string, workload: string | null, message: string, data = {}): EeEvent {
  const e: EeEvent = { id: randomUUID(), time: sys.now().toISOString(), type, workload, message, data }
  j.events.push(e)
  return e
}

function nodeBin(contract: AppContract): string {
  return `${PATHS.runtimes}/node-${contract.node}/bin`
}

async function readContract(sys: System, dir: string, w: Pick<Workload, 'name' | 'tier'>): Promise<AppContract> {
  const raw = await sys.readFile(`${dir}/ee.json`)
  if (raw === null) {
    throw new Error(`${w.name}: release has no ee.json — every workload declares how it builds and runs (D6)`)
  }
  const parsed = appContractSchema.safeParse(JSON.parse(raw))
  if (!parsed.success) throw new Error(`${w.name}: ee.json is invalid: ${parsed.error.message}`)
  assertInCatalog(parsed.data, w.tier)
  await assertCapabilitiesInstalled((p) => sys.exists(p), w.name, parsed.data.capabilities)
  return parsed.data
}

/**
 * A workload holding host ports cannot run two slots at once (the second could not
 * bind them), so its deploys stop the live slot before starting the candidate.
 */
function hasHostPorts(w: Workload): boolean {
  return (w.ports ?? []).length > 0
}

/** Run build steps in a transient, sandboxed systemd unit as the unprivileged ee-build user. */
async function sandboxedBuild(
  sys: System,
  w: Workload,
  dir: string,
  contract: AppContract,
  deploy?: DeployHandle,
  buildEnv: Record<string, string> = {},
): Promise<void> {
  if (contract.build.length === 0) return
  deploy?.().stage('building')
  const buildMemoryMb = Math.max(w.resources.memoryMb, 1536)
  await mustRun(sys, 'chown', ['-R', 'ee-build:ee-build', dir])
  for (const step of contract.build) {
    const [program, ...args] = step
    if (!program) throw new Error(`${w.name}: empty build step`)
    const resolved = program === 'node' || program === 'npm' || program === 'npx' ? `${nodeBin(contract)}/${program}` : program
    // The app's encrypted env vars reach the build through a root-only file
    // systemd reads before dropping privileges — never argv (visible in ps).
    const envFile = `${PATHS.buildEnvDir}/${w.name}-${Date.now()}-${randomUUID().slice(0, 8)}.env`
    await sys.mkdirp(PATHS.buildEnvDir, 0o700)
    await sys.writeFile(envFile, renderEnvFile(buildEnv), 0o600)
    let r: RunResult
    try {
      r = await sys.run(
      'systemd-run',
      [
        '--wait',
        '--pipe',
        '--collect',
        '--quiet',
        `--unit=ee-build-${w.name}-${Date.now()}`,
        '-p', 'User=ee-build',
        '-p', 'Group=ee-build',
        '-p', 'NoNewPrivileges=yes',
        '-p', 'ProtectSystem=strict',
        '-p', 'ProtectHome=yes',
        '-p', 'PrivateTmp=yes',
        '-p', 'PrivateDevices=yes',
        '-p', `ReadWritePaths=${dir}`,
        '-p', `MemoryMax=${buildMemoryMb}M`,
        '-p', 'RuntimeMaxSec=1200',
        '-p', `EnvironmentFile=${envFile}`,
        `--working-directory=${dir}`,
        '-E', `PATH=${nodeBin(contract)}:/usr/bin:/bin`,
        '-E', 'HOME=/tmp',
        '-E', 'NODE_ENV=production',
        // npm would omit devDependencies under NODE_ENV=production, but builds need
        // them (vite, rollup's native binary). Nixpacks does the same.
        '-E', 'npm_config_include=dev',
        // Node's default heap stops big builds (vite on ~5k modules) short of the
        // cap; give it 75%. An app's own NODE_OPTIONS (env file) still wins.
        '-E', `NODE_OPTIONS=--max-old-space-size=${Math.floor(buildMemoryMb * 0.75)}`,
        '-E', 'npm_config_cache=/tmp/npm-cache',
        resolved,
        ...args,
      ],
      { timeoutMs: 1_260_000 },
      )
    } finally {
      await sys.remove(envFile)
    }
    deploy?.().log('build', `$ ${step.join(' ')}\n${[r.stdout, r.stderr].filter((t) => t.trim()).join('\n').trimEnd()}`)
    if (r.code !== 0) {
      throw new Error(`${w.name}: build step \`${step.join(' ')}\` failed (exit ${r.code}): ${(r.stderr || r.stdout).trim().slice(-3000)}`)
    }
  }
  await mustRun(sys, 'chown', ['-R', 'root:root', dir])
}

export async function prepareRelease(
  sys: System,
  w: Workload,
  deploy?: DeployHandle,
  buildEnv: Record<string, string> = {},
): Promise<PreparedRelease> {
  const base = w.source.kind === 'release' ? w.source.sha256.slice(0, 16) : w.source.rev.slice(0, 16)
  // An owner contract is part of the release: a changed contract is a new release.
  const withContract = w.contract ? `${base}-${sha(JSON.stringify(w.contract)).slice(0, 8)}` : base
  // So are the build-time env vars (a changed value rebuilds); only a hash is used.
  const envKeys = Object.keys(buildEnv).sort()
  const id = envKeys.length
    ? `${withContract}-e${sha(JSON.stringify(envKeys.map((k) => [k, buildEnv[k]]))).slice(0, 8)}`
    : withContract
  const dir = `${PATHS.workloads}/${w.name}/releases/${id}`
  if (await sys.exists(`${dir}/.ee-ready`)) {
    return { id, dir, contract: await readContract(sys, dir, w) }
  }
  // Own temp dir per unpack: the CLI's first deploy and the daemon's tick can
  // prepare the same release at once; a shared .partial dir corrupts both.
  const tmp = `${dir}.partial-${process.pid}-${randomUUID().slice(0, 8)}`
  deploy?.().stage('fetching')
  await sys.mkdirp(tmp)
  if (w.source.kind === 'release') {
    const actual = await sys.sha256File(w.source.tarball)
    if (actual !== w.source.sha256) {
      throw new Error(`${w.name}: release checksum mismatch (expected ${w.source.sha256}, got ${actual})`)
    }
    await mustRun(sys, 'tar', ['-xzf', w.source.tarball, '-C', tmp, '--no-same-owner'])
  } else {
    const mirror = `${PATHS.company}/${w.source.mirror}`
    // git archive | tar: the release never contains .git, only the tree at that rev.
    await mustRun(sys, 'sh', ['-c', 'git -C "$1" archive --format=tar "$2" | tar -x -C "$3" --no-same-owner', 'sh', mirror, w.source.rev, tmp])
  }
  if (w.contract) {
    // The owner's contract (company repo) wins over anything the repo ships.
    await sys.writeFile(`${tmp}/ee.json`, JSON.stringify(w.contract, null, 2) + '\n', 0o644)
  }
  const contract = await readContract(sys, tmp, w)
  await sandboxedBuild(sys, w, tmp, contract, deploy, buildEnv)
  await mustRun(sys, 'chmod', ['-R', 'a+rX,go-w', tmp])
  await sys.writeFile(`${tmp}/.ee-ready`, `${id}\n`)
  // Another unpack of the same release finished first: keep its copy.
  if (await sys.exists(`${dir}/.ee-ready`)) {
    await sys.remove(tmp)
    return { id, dir, contract: await readContract(sys, dir, w) }
  }
  await sys.remove(dir)
  await mustRun(sys, 'mv', [tmp, dir])
  return { id, dir, contract }
}

/** The env a workload gets for its own database (pure: also used at boot by render-env). */
export function databaseEnv(w: Workload, password: string): Record<string, string> {
  const role = w.name.replace(/-/g, '_')
  const url = `postgres://${role}:${password}@127.0.0.1:5432/${role}`
  return w.tier === 'system' ? { DATABASE_URL: url, DATABASE_ADMIN_URL: url } : { DATABASE_URL: url }
}

/** Declared secrets for a workload; fails loudly on any that was never set. */
export function declaredSecretValues(secrets: SecretMap, w: Workload): Record<string, string> {
  const stored = secrets[w.name] ?? {}
  const values: Record<string, string> = {}
  for (const name of w.secrets) {
    const v = stored[name]
    if (v === undefined) {
      throw new Error(`${w.name}: secret ${name} is declared but not set — \`ee secret set ${w.name} ${name}\``)
    }
    values[name] = v
  }
  return values
}

const quoteIdent = (s: string) => `"${s.replace(/"/g, '""')}"`

/** Each workload that declares `postgres` gets its own database + login (D17). */
async function ensureDatabase(ctx: ReconcileContext, w: Workload): Promise<Record<string, string>> {
  const all = ctx.secrets.all()
  const pgSecrets = all['_postgres'] ?? {}
  let password = pgSecrets[w.name]
  if (!password) {
    password = generateSecret(24)
    await ctx.secrets.set('_postgres', w.name, password)
  }
  const role = w.name.replace(/-/g, '_')
  const superuser = w.tier === 'system'
  const sql = [
    `DO $$ BEGIN
       IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}') THEN
         CREATE ROLE ${quoteIdent(role)} LOGIN ${superuser ? 'SUPERUSER' : 'NOSUPERUSER NOCREATEDB NOCREATEROLE'} PASSWORD '${password}';
       ELSE
         ALTER ROLE ${quoteIdent(role)} LOGIN ${superuser ? 'SUPERUSER' : 'NOSUPERUSER NOCREATEDB NOCREATEROLE'} PASSWORD '${password}';
       END IF;
     END $$;`,
  ].join('\n')
  await mustRun(ctx.sys, 'runuser', ['-u', 'postgres', '--', 'psql', '-q', '-v', 'ON_ERROR_STOP=1', '-c', sql])
  const exists = await mustRun(ctx.sys, 'runuser', [
    '-u', 'postgres', '--', 'psql', '-tAq', '-c', `SELECT 1 FROM pg_database WHERE datname = '${role}'`,
  ])
  if (exists.trim() !== '1') {
    await mustRun(ctx.sys, 'runuser', ['-u', 'postgres', '--', 'createdb', '-O', role, role])
  }
  {
    // Always, superuser or not: no other role may even connect to this database.
    await mustRun(ctx.sys, 'runuser', [
      '-u', 'postgres', '--', 'psql', '-q', '-v', 'ON_ERROR_STOP=1', '-c',
      `REVOKE ALL ON DATABASE ${quoteIdent(role)} FROM PUBLIC; GRANT ALL ON DATABASE ${quoteIdent(role)} TO ${quoteIdent(role)};`,
    ])
  }
  return databaseEnv(w, password)
}

async function envFor(ctx: ReconcileContext, w: Workload, contract: AppContract): Promise<Record<string, string>> {
  const values = declaredSecretValues(ctx.secrets.all(), w)
  if (contract.services.includes('postgres')) Object.assign(values, await ensureDatabase(ctx, w))
  return values
}

/**
 * Boot path (ee-env.service): /run is a tmpfs, so env files vanish on reboot.
 * Re-render them for every live slot from the encrypted store before workloads start.
 */
export async function renderLiveEnvFiles(sys: System, desired: DesiredState, journal: Journal, secrets: SecretMap): Promise<number> {
  let n = 0
  for (const w of desired.workloads) {
    const entry = journal.workloads[w.name]
    const live = entry?.active ? entry.slots[entry.active] : undefined
    if (!entry?.active || !live) continue
    const contract = await readContract(sys, `${PATHS.workloads}/${w.name}/releases/${live.release}`, w)
    const values = declaredSecretValues(secrets, w)
    if (contract.services.includes('postgres')) {
      const pw = secrets['_postgres']?.[w.name]
      if (!pw) throw new Error(`${w.name}: no database password in the store`)
      Object.assign(values, databaseEnv(w, pw))
    }
    Object.assign(values, linkedEnv(desired, w, secrets, live.port))
    await sys.writeFile(`${PATHS.envDir}/${w.name}-${entry.active}.env`, renderEnvFile(values), 0o600)
    n++
  }
  return n
}

/** A candidate that systemd restarted this often is crash-looping: fail now, not at the deadline. */
const CRASH_RESTARTS = 3

async function unitShow(sys: System, unit: string, prop: string): Promise<string> {
  return (await sys.run('systemctl', ['show', '-p', prop, '--value', unit])).stdout.trim()
}

async function waitHealthy(ctx: ReconcileContext, unit: string, port: number, path: string, onTick: () => Promise<void>): Promise<string | null> {
  const timeoutMs = ctx.healthTimeoutMs ?? 240_000
  const deadline = ctx.sys.now().getTime() + timeoutMs
  for (let i = 0; ctx.sys.now().getTime() < deadline; i++) {
    const state = (await ctx.sys.run('systemctl', ['is-active', unit])).stdout.trim()
    const restarts = Number(await unitShow(ctx.sys, unit, 'NRestarts')) || 0
    if (state === 'failed' || restarts >= CRASH_RESTARTS) {
      const status = await unitShow(ctx.sys, unit, 'ExecMainStatus')
      return `the app crashed on start (exit status ${status || 'unknown'}${restarts > 0 ? `, ${restarts} restarts` : ''}); its start output is in the deploy log`
    }
    if (state === 'active' && (await ctx.sys.httpOk(port, path, 3000))) return null
    if (i % 5 === 4) await onTick()
    await ctx.sys.sleep(1000)
  }
  return `the app started but did not answer GET ${path} within ${Math.round(timeoutMs / 1000)}s`
}

/**
 * The core smoke (plan/phase-upgrades.md §6.4 step 4): beyond its health check, a new os must
 * render the pages every visitor reaches first — the sign-in page and the web app manifest, both
 * rendered from the company's data on the migrated schema — before it takes traffic.
 */
export const OS_CORE_SMOKE = ['/login', '/manifest.webmanifest'] as const

async function coreSmoke(ctx: ReconcileContext, w: Workload, port: number): Promise<string | null> {
  if (w.tier !== 'system' || w.name !== 'os') return null
  for (const path of OS_CORE_SMOKE) {
    if (!(await ctx.sys.httpOk(port, path, 10_000))) return `the app is healthy but failed the core smoke: GET ${path} did not answer 2xx/3xx`
  }
  return null
}

/** The candidate's own output since this attempt started (bounded; redacted by the deploy log). */
async function unitLogs(sys: System, unit: string, sinceMs: number): Promise<string> {
  const since = `@${Math.floor(sinceMs / 1000)}`
  return (await sys.run('journalctl', ['-u', unit, '--since', since, '-n', '400', '--no-pager', '-o', 'cat'])).stdout.trimEnd()
}

/**
 * Deploy a node or binary workload: no-op when live, else to the other slot behind
 * the health gate. Blue-green (the old slot serves until the candidate is healthy),
 * except for workloads holding host ports: those stop the live slot first, and a
 * failed candidate starts it again (a deploy of livekit drops calls in progress).
 */
async function reconcileNode(
  ctx: ReconcileContext,
  state: LinkState,
  w: Workload,
  rel: PreparedRelease,
  deploy: DeployHandle,
): Promise<Upstream | null> {
  const { sys, journal } = ctx
  const entry = workloadEntry(journal, w.name)
  const base = await envFor(ctx, w, rel.contract)
  const envAt = (slotPort: number) => ({ ...base, ...linkedEnv(state, w, ctx.secrets.all(), slotPort) })
  const groups = w.tier === 'system' && w.name === 'os' ? [CONTROL_GROUP] : []
  // The slot port is not part of the fingerprint (the same config on either slot is the
  // same deploy): env that carries it (livekit's config) is fingerprinted at port 0.
  // The unit ee renders is part of it, at a fixed slot and port: an ee upgrade that changes
  // the template (hardening, exec line) redeploys workloads whose release and config did not
  // change. A unit ee cannot render fingerprints as its error; the deploy below fails loudly on it.
  let unitShape: string
  try {
    unitShape = renderUnit({ workload: w, contract: rel.contract, slot: 'a', port: 0, releaseDir: rel.dir, supplementaryGroups: groups })
  } catch (err) {
    unitShape = `unrenderable: ${(err as Error).message}`
  }
  const fingerprint = sha(JSON.stringify({ rel: rel.id, w, env: envAt(0), groups, unit: unitShape }))
  const active = entry.active
  const live = active ? entry.slots[active] : undefined
  const exclusive = hasHostPorts(w)

  if (active && live && live.fingerprint === fingerprint) {
    const state = (await sys.run('systemctl', ['is-active', unitName(w.name, active)])).stdout.trim()
    if (state !== 'active') {
      await mustRun(sys, 'systemctl', ['start', unitName(w.name, active)])
      emit(journal, sys, 'workload.repaired', w.name, `restarted ${unitName(w.name, active)} (was ${state})`)
    }
    return { kind: 'proxy', port: live.port }
  }

  if (entry.failedFingerprint === fingerprint) {
    // Same release + config already failed its health gate: don't flap it every tick.
    // Any change to desired state (new rev, env, secrets) produces a new fingerprint and retries.
    if (live) {
      ctx.deployFailures?.push(`${w.name}: ${entry.lastError ?? 'the last deploy failed'} (unchanged since; the previous release keeps serving)`)
      return { kind: 'proxy', port: live.port }
    }
    throw new ReportedError(`${w.name}: ${entry.lastError ?? 'the last deploy failed'} (unchanged since; fix it and redeploy)`)
  }

  const cand: Slot = active === 'a' ? 'b' : 'a'
  const port = entry.basePort + (cand === 'a' ? 0 : 1)
  const unit = unitName(w.name, cand)
  const run = deploy()
  run.record.release = rel.id
  run.stage('starting')
  await sys.writeFile(`${PATHS.envDir}/${w.name}-${cand}.env`, renderEnvFile(envAt(port)), 0o600)
  let text: string
  try {
    text = renderUnit({ workload: w, contract: rel.contract, slot: cand, port, releaseDir: rel.dir, supplementaryGroups: groups })
  } catch (err) {
    // A start ee cannot run (e.g. a bad start command) fails like a health-gate
    // failure: recorded once, with its reason in the deploy log, never retried
    // until desired state changes.
    const failure = `${w.name} could not be started: ${(err as Error).message}`
    run.log('start', failure, 'replace')
    entry.lastError = failure
    entry.failedFingerprint = fingerprint
    await run.fail(failure)
    emit(journal, sys, 'deploy.failed', w.name, failure, { release: rel.id, deployId: run.record.id, stage: 'starting' })
    throw new ReportedError(failure)
  }
  if (groups.length > 0) await sys.mkdirp(PATHS.controlSocketDir, 0o750) // bind target must exist before the unit starts
  await sys.writeFile(`${PATHS.unitDir}/${unit}`, text)
  await mustRun(sys, 'systemctl', ['daemon-reload'])
  await sys.run('systemctl', ['reset-failed', unit])
  // Host ports are exclusive: the live slot lets go of them before the candidate binds them.
  const stoppedLive = exclusive && active && live ? unitName(w.name, active) : null
  if (stoppedLive) await mustRun(sys, 'systemctl', ['stop', stoppedLive])
  // A failing start is not an exception here: the health gate below reports it, with logs.
  const startedMs = sys.now().getTime()
  await sys.run('systemctl', ['restart', unit])
  emit(
    journal,
    sys,
    'deploy.started',
    w.name,
    `starting ${unit} with release ${rel.id}${stoppedLive ? ` (stopped ${stoppedLive} first: its host ports are exclusive)` : ''}`,
    { release: rel.id, slot: cand, deployId: run.record.id },
  )
  run.stage('health')

  const captureStart = async () => run.log('start', await unitLogs(sys, unit, startedMs), 'replace')
  // Health first, then (os only) the core smoke: both pass before the edge ever points here.
  const failure = (await waitHealthy(ctx, unit, port, rel.contract.health, captureStart)) ?? (await coreSmoke(ctx, w, port))
  await captureStart()
  if (failure) {
    // Stop AND disable: a failed candidate never crash-loops in the background or comes back at boot.
    await sys.run('systemctl', ['disable', '--now', '--quiet', unit])
    await sys.run('systemctl', ['reset-failed', unit])
    // The live slot was stopped for the candidate: bring it back (the next pass repairs it if it does not stay up).
    if (stoppedLive) await mustRun(sys, 'systemctl', ['start', stoppedLive])
    const previous = stoppedLive ? 'the previous release was started again' : 'the previous release keeps serving'
    entry.lastError = failure
    entry.failedFingerprint = fingerprint
    await run.fail(failure)
    emit(journal, sys, 'deploy.failed', w.name, `${failure}; ${live ? previous : 'nothing was live before'}`, {
      release: rel.id,
      deployId: run.record.id,
      stage: 'health',
      logs: run.tail(60),
    })
    if (!live) throw new ReportedError(`${w.name}: ${failure}`)
    ctx.deployFailures?.push(`${w.name}: ${failure}; ${previous}`)
    return { kind: 'proxy', port: live.port }
  }

  entry.slots[cand] = { release: rel.id, fingerprint, port }
  entry.active = cand
  entry.lastError = null
  entry.failedFingerprint = null
  await mustRun(sys, 'systemctl', ['enable', '--quiet', unit])
  await run.succeed(rel.id)
  emit(journal, sys, 'deploy.succeeded', w.name, `${unit} is healthy; release ${rel.id} is live`, { release: rel.id, slot: cand, deployId: run.record.id })
  return { kind: 'proxy', port }
}

async function retireOldSlot(sys: System, w: string, keep: Slot): Promise<void> {
  const old = unitName(w, keep === 'a' ? 'b' : 'a')
  await sys.run('systemctl', ['disable', '--now', '--quiet', old])
}

/**
 * An explicit deploy request (the owner's click, POST /v1/apps or /v1/deploy)
 * retries a release that already failed; the periodic tick never does.
 */
export function allowRetry(journal: Journal, name: string): void {
  const entry = journal.workloads[name]
  if (entry) entry.failedFingerprint = null
}

/** Render the complete edge and load it into Caddy when it changed (the journal remembers what is loaded). */
export async function applyEdge(sys: System, journal: Journal, input: CaddyInput): Promise<void> {
  const caddy = renderCaddyConfig(input)
  const fingerprint = sha(JSON.stringify(caddy))
  if (journal.caddyFingerprint === fingerprint) return
  await sys.caddyLoad(caddy)
  // Read by Caddy at boot as user caddy; holds only hosts and loopback ports, never secrets.
  await sys.writeFile(PATHS.caddyConfig, JSON.stringify(caddy, null, 2) + '\n', 0o644)
  journal.caddyFingerprint = fingerprint
  const hosts = [...input.routes.map((r) => r.host), ...(input.previews ?? []).map((p) => p.host)]
  emit(journal, sys, 'edge.updated', null, `edge serves ${hosts.join(', ') || 'no hosts'}`)
}

export async function reconcile(ctx: ReconcileContext): Promise<DesiredState> {
  const { sys, journal } = ctx
  const desired = await ctx.repo.read()
  const upstreams: Record<string, Upstream> = {}
  const errors: string[] = []
  const failures: string[] = []
  ctx.deployFailures = failures

  const redactions = () => secretValues(ctx.secrets.all())
  // Module workloads (a `module` field) take their own path below (modules.ts).
  for (const w of desired.workloads.filter((x) => !isModuleWorkload(x))) {
    let run: DeployRun | null = null
    const deploy: DeployHandle = () => (run ??= new DeployRun(sys, journal, w.name, redactions))
    // A release that already failed to unpack/build is not rebuilt until the workload's spec changes.
    const prepFingerprint = `prepare:${sha(JSON.stringify(w))}`
    let preparing = true
    try {
      const entry = workloadEntry(journal, w.name)
      if (entry.failedFingerprint === prepFingerprint) {
        throw new ReportedError(`${entry.lastError ?? `${w.name}: the last build failed`} (unchanged since; fix it and redeploy)`)
      }
      // Apps get their own encrypted env vars at build time too (system workloads build from a release).
      const rel = await prepareRelease(sys, w, deploy, w.tier === 'app' ? declaredSecretValues(ctx.secrets.all(), w) : {})
      preparing = false
      if (rel.contract.runtime === 'static') {
        const root = `${rel.dir}/${rel.contract.staticDir}`
        if (entry.staticRoot !== root) {
          await deploy().succeed(rel.id)
          emit(journal, sys, 'deploy.succeeded', w.name, `static release ${rel.id} is live`, { deployId: deploy().record.id })
        }
        entry.staticRoot = root
        entry.lastError = null
        entry.failedFingerprint = null
        upstreams[w.name] = { kind: 'static', root }
        continue
      }
      const up = await reconcileNode(ctx, desired, w, rel, deploy)
      if (up) upstreams[w.name] = up
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      errors.push(message)
      const entry = workloadEntry(journal, w.name)
      if (!(err instanceof ReportedError)) {
        // Record a failure once: an identical error on the next tick is not a new event.
        const fresh = message !== entry.lastError || run !== null
        entry.lastError = message
        if (preparing) entry.failedFingerprint = prepFingerprint
        if (fresh) {
          const r = deploy()
          const stage = r.record.stage
          await r.fail(message)
          emit(journal, sys, 'workload.error', w.name, message, { deployId: r.record.id, stage, logs: r.tail(60) })
        }
      }
      const live = entry.active ? entry.slots[entry.active] : undefined
      if (live) upstreams[w.name] = { kind: 'proxy', port: live.port }
      else if (entry.staticRoot) upstreams[w.name] = { kind: 'static', root: entry.staticRoot }
    }
  }

  // Routes whose workload has nothing live are left out — and reported — rather than breaking the edge.
  const routable = desired.routes.filter((r) => {
    if (upstreams[r.workload]) return true
    errors.push(`route ${r.host}: ${r.workload} has nothing live`)
    return false
  })
  const edgeInput: CaddyInput = {
    routes: routable,
    upstreams,
    acmeEmail: desired.settings.acmeEmail,
    trustedProxy: desired.settings.trustedProxy,
    suspended: desired.settings.suspended,
    internal: [
      { port: OS_INTERNAL_PORT, workload: 'os' },
      ...(desired.workloads.some((w) => w.name === LIVEKIT_WORKLOAD) ? [{ port: LIVEKIT_INTERNAL_PORT, workload: LIVEKIT_WORKLOAD }] : []),
    ],
  }
  await (ctx.edge ?? ((input) => applyEdge(sys, journal, input)))(edgeInput)

  // Only now — after the edge points at the new slots — drain the old ones.
  for (const w of desired.workloads) {
    const entry = journal.workloads[w.name]
    if (entry?.active) await retireOldSlot(sys, w.name, entry.active)
  }

  // Workloads no longer desired: stop and remove their units.
  const names = new Set(desired.workloads.map((w) => w.name))
  for (const name of Object.keys(journal.workloads)) {
    if (names.has(name)) continue
    for (const slot of ['a', 'b'] as const) {
      await sys.run('systemctl', ['disable', '--now', '--quiet', unitName(name, slot)])
      await sys.remove(`${PATHS.unitDir}/${unitName(name, slot)}`)
    }
    delete journal.workloads[name]
    emit(journal, sys, 'workload.removed', name, `${name} is no longer desired; stopped`)
  }

  // ── Module path (plan/phase-upgrades-u2.md §5, modules.ts): receipt check, build, one slot, health gate.
  errors.push(...(await reconcileModules({ sys, journal, secrets: ctx.secrets, ...(ctx.egress ? { egress: ctx.egress } : {}) }, desired)))

  journal.appliedRev = desired.rev
  await saveJournal(sys, journal)
  errors.push(...failures)
  if (errors.length > 0) {
    throw new Error(`reconcile finished with errors:\n- ${errors.join('\n- ')}`)
  }
  return desired
}
