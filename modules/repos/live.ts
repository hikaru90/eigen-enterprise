import type { OfficialModuleContext } from '$lib/module-host/context'
import type { DriveSourcePort, DriveSourceWriterPort } from '$lib/ports/drive'
import type { ReposConnectedPort } from '$lib/ports/repos'
import type { ReposSyncedPayload, SyncLog, TickResult, TokenClientFactory } from './sync'
import { hostname } from 'node:os'
import { env } from '$lib/server/env/private-env'
import { createGitHubTokenClient } from '$lib/server/github/token'
import { pluginOn } from '$lib/server/plugins/background'
import { redactForLog } from '$lib/server/observability/redact-for-log'
import { dbReposStore } from './db-store'
import { REPOS_MODULE_ID } from './manifest'
import { tokenSealKey } from './seal'
import { createReposService, type ReposService } from './service'
import { liveSummarizer } from './summary'
import { REPOS_SYNCED_EVENT } from './sync'
import { liveTarballReader, liveTarballSweeper } from './tarball'

/**
 * Live wiring of the GitHub repos module: the Postgres store, the sealing key from
 * TENANT_MASTER_KEY (read at use time, fails loud without it), Drive's source writer through the
 * port `drive.source-writer` (plan/phase-module-releases.md §11; looked up on every call, never
 * cached, so a Drive swap is picked up), and the core's GitHub token client ($lib/server/github/token,
 * reached through the host surface: core code, not another module, so no port is needed).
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

const tokenClient = (tarballDir: string): TokenClientFactory => (token) =>
  createGitHubTokenClient({
    token,
    fetch,
    timeoutMs: GITHUB_TIMEOUT_MS,
    tarballDir,
    tarballTimeoutMs: GITHUB_TARBALL_TIMEOUT_MS,
    tarballMaxBytes: GITHUB_TARBALL_MAX_BYTES,
    // Test seam (the e2e mock GitHub); same precedent as llm/oauth/github-copilot.ts.
    apiBase: process.env.GITHUB_TOKEN_API_BASE_URL?.trim() || 'https://api.github.com',
    codeloadOrigin: process.env.GITHUB_CODELOAD_BASE_URL?.trim() || 'https://codeload.github.com',
  })

const log: SyncLog = (message, fields) => console.warn(message, redactForLog(fields))

/** `repos.synced` on the kernel's event sink (CloudEvents source urn:eigenenterprise:module:repos). */
async function emitSynced(payload: ReposSyncedPayload): Promise<void> {
  const { emitKernelEvent } = await import('$lib/kernel/events')
  const { moduleSource } = await import('$lib/kernel/cloudevents')
  await emitKernelEvent(ctx().eventSink, { type: REPOS_SYNCED_EVENT, source: moduleSource(REPOS_MODULE_ID), payload })
}

/** The repos service, wired now (the Drive port and its scratch dir are resolved on every call). */
export async function reposService(): Promise<ReposService> {
  const tarballDir = (await driveWriter()).scratchDir(GITHUB_TARBALL_SCRATCH)
  return createReposService({
    store: dbReposStore(),
    drive: drivePort,
    client: tokenClient(tarballDir),
    // The streaming tar reader and the temp-file sweeper (M1, via tarball.ts):
    // the sync's only way to consume and clean up downloaded tarballs.
    readTarball: liveTarballReader,
    sweepTarballs: liveTarballSweeper,
    tarballDir,
    tarballMaxBytes: GITHUB_TARBALL_MAX_BYTES,
    key: () => tokenSealKey(env.TENANT_MASTER_KEY),
    now: () => new Date(),
    owner: `${hostname()}:${process.pid}`,
    log,
    summarizer: liveSummarizer(),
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

/** One tick: only while the module is on; a failure is logged loudly and the next tick runs anyway. */
export async function runReposTick(): Promise<void> {
  if (ticking) return
  ticking = true
  try {
    if (await pluginOn(REPOS_MODULE_ID, 'GitHub repo sync')) await reposTick()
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

/** `repos.connected` (src/lib/ports/repos.ts): the synced repos, for the orchestrator's block. */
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
}
