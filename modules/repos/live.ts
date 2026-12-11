import { hostname } from 'node:os'
import { drizzle } from 'drizzle-orm/postgres-js'
import {
  githubOf,
  keysOf,
  redactForLog,
  type DriveSourcePort,
  type DriveSourceWriterPort,
  type OfficialModuleContext,
  type ReposConnectedPort,
} from 'eigen-sdk/official'
import type { ReposSyncedPayload, SyncLog, TickResult, TokenClientFactory } from './sync'
import { dbReposStore } from './db-store'
import { REPOS_MODULE_ID, reposManifest } from './manifest'
import { TOKEN_KEY_PURPOSE } from './seal'
import { createReposService, type ReposService } from './service'
import { liveSummarizer } from './summary'
import { REPOS_SYNCED_EVENT } from './sync'
import type { TarballReader, TarballSweeper } from './tarball'

/**
 * Live wiring of the GitHub repos module, all through the SDK context the core's module host
 * injects (plan/phase-module-repos.md R1, R3): its tables on its own connection (ctx.data.db(),
 * schema mod_repos), the token-sealing key from the host (`ctx.keys`, derived from TENANT_MASTER_KEY
 * at use time, fails loud without it), Drive's source writer through the port `drive.source-writer`
 * (plan/phase-module-releases.md §11; looked up on every call, never cached, so a Drive swap is
 * picked up), GitHub's token client, tarball reader and sweeper from `ctx.github`, and the summary
 * on the core's gateway (`ctx.llm`, `ctx.company`).
 */

const GITHUB_TIMEOUT_MS = 20_000
/**
 * A tarball download (plan/github-drive-full-mirror.md §3) runs inside one
 * repo's sync claim (CLAIM_LEASE_MS, 10 min), so it must end well before the
 * claim lapses and another process could take the same repo.
 */
const GITHUB_TARBALL_TIMEOUT_MS = 8 * 60_000
/** The download cap: the plan's 2 GB per repo (§2.4). */
const GITHUB_TARBALL_MAX_BYTES = 2 * 1024 ** 3
/** Tarballs are streamed into `<Drive storage>/github-tarballs` (Drive's scratchDir fails loud without storage). */
const GITHUB_TARBALL_SCRATCH = 'github-tarballs'

let context: OfficialModuleContext | null = null

/** Called by official.ts with the module context (tools, ports and start all get the same one). */
export function bindReposContext(ctx: OfficialModuleContext): void {
  context = ctx
}

function ctx(): OfficialModuleContext {
  if (!context)
    throw new Error('GitHub repos is not loaded: its module context is bound when the module host registers it (official.ts)')
  return context
}

/** Drive's source writer, looked up now (port_unavailable when Drive is not there or switched off). */
const driveWriter = () => ctx().ports.get<DriveSourceWriterPort>('drive.source-writer')

/** A DriveSourcePort whose every call looks the Drive port up at call time. */
const drivePort: DriveSourcePort = {
  ensureRoot: async (...a) => (await driveWriter()).ensureRoot(...a),
  upsertFolder: async (...a) => (await driveWriter()).upsertFolder(...a),
  upsertText: async (...a) => (await driveWriter()).upsertText(...a),
  upsertBytes: async (...a) => (await driveWriter()).upsertBytes(...a),
  upsertMany: async (...a) => (await driveWriter()).upsertMany(...a),
  remove: async (...a) => (await driveWriter()).remove(...a),
  list: async (...a) => (await driveWriter()).list(...a),
}

/** The host's token client (it adds fetch and the GitHub origins, incl. the e2e mock GitHub's seams). */
const tokenClient = (tarballDir: string): TokenClientFactory => (token) =>
  githubOf(ctx()).tokenClient({
    token,
    timeoutMs: GITHUB_TIMEOUT_MS,
    tarballDir,
    tarballTimeoutMs: GITHUB_TARBALL_TIMEOUT_MS,
    tarballMaxBytes: GITHUB_TARBALL_MAX_BYTES,
  })

/** The streaming tar reader and the temp-file sweeper (the host's GitHub service, via tarball.ts's shapes). */
const tarballReader: TarballReader = (filePath, opts) => githubOf(ctx()).readTarGz(filePath, opts)
const tarballSweeper: TarballSweeper = (dir, olderThanMs, now) => githubOf(ctx()).sweepTarballs(dir, olderThanMs, now)

const log: SyncLog = (message, fields) => console.warn(message, redactForLog(fields))

/** `repos.synced` through the SDK (the host stamps source urn:eigenenterprise:module:repos). */
async function emitSynced(payload: ReposSyncedPayload): Promise<void> {
  await ctx().events.emit(REPOS_SYNCED_EVENT, payload)
}

/**
 * The token-sealing key, asked of the host when the service is wired; a failure (no master key)
 * is kept and thrown where the key is used, as before (listing works, storing a token fails loud).
 */
async function sealKey(): Promise<() => Uint8Array> {
  try {
    const key = await keysOf(ctx()).legacyKey(TOKEN_KEY_PURPOSE)
    return () => key
  } catch (err) {
    return () => {
      throw err
    }
  }
}

/** The repos service, wired now (the Drive port and its scratch dir are resolved on every call). */
export async function reposService(): Promise<ReposService> {
  const c = ctx()
  const tarballDir = (await driveWriter()).scratchDir(GITHUB_TARBALL_SCRATCH)
  return createReposService({
    store: dbReposStore(() => drizzle(c.data.db())),
    drive: drivePort,
    client: tokenClient(tarballDir),
    // The streaming tar reader and the temp-file sweeper (the host's, via tarball.ts):
    // the sync's only way to consume and clean up downloaded tarballs.
    readTarball: tarballReader,
    sweepTarballs: tarballSweeper,
    tarballDir,
    tarballMaxBytes: GITHUB_TARBALL_MAX_BYTES,
    key: await sealKey(),
    now: () => new Date(),
    owner: `${hostname()}:${process.pid}`,
    log,
    summarizer: liveSummarizer(c),
    emitSynced,
  })
}

/** One poller pass (every 60 s; each repo is due every 15 minutes). */
export async function reposTick(): Promise<TickResult> {
  const out = await (await reposService()).tick()
  if (out.claimed > 0) console.info('[repos] tick', out)
  return out
}

/** The sync tick (plan/github-drive.md §3), formerly on the job-queue tick. */
export const REPOS_TICK_MS = 60_000
let timer: ReturnType<typeof setInterval> | null = null
let ticking = false

/** Whether the module is switched on (the page's status pill; the tick's gate). */
export async function reposActive(): Promise<boolean> {
  return ctx().activations.get(REPOS_MODULE_ID)
}

/**
 * Whether background work may run now; false = skipped, logged once for this run (the line the
 * core's pluginOn wrote: "<plugin name> is switched off: skipped <work>").
 */
async function moduleOn(work: string): Promise<boolean> {
  if (await reposActive()) return true
  console.info(`[plugins] ${reposManifest.name} is switched off: skipped ${work}`)
  return false
}

/** One tick: only while the module is on; a failure is logged loudly and the next tick runs anyway. */
export async function runReposTick(): Promise<void> {
  if (ticking) return
  ticking = true
  try {
    if (await moduleOn('GitHub repo sync')) await reposTick()
  } catch (err) {
    console.error('[repos] background tick failed', { message: err instanceof Error ? err.message : String(err) })
  } finally {
    ticking = false
  }
}

/** start(ctx): the 60 s sync tick. */
export function startRepos(c: OfficialModuleContext): void {
  bindReposContext(c)
  stopRepos()
  timer = setInterval(() => void runReposTick(), REPOS_TICK_MS)
  timer.unref?.()
}

/** stop(): clears the tick (before a swap or rollback). */
export function stopRepos(): void {
  if (timer) clearInterval(timer)
  timer = null
}

/** `repos.connected` (published/ports.ts): the synced repos, for the orchestrator's block; the enabled count, for the Drive header. */
export const reposConnectedPort: ReposConnectedPort = {
  list: async () =>
    (await (await reposService()).briefs()).map((b) => ({
      fullName: b.fullName,
      lastPushAt: b.lastPushAt,
      openPulls: b.openPulls,
      summary: b.summaryFirstSentence,
      summaryStale: b.summaryStale,
      driveFolderId: b.driveFolderId,
    })),
  enabledCount: async () => {
    const c = ctx()
    return (await dbReposStore(() => drizzle(c.data.db())).sources()).filter((s) => s.enabled).length
  },
}
