import { isDirectHuman, toolError, type EeDeploy, type EeEvent, type ModuleEe, type EeStatusView as EeStatus, type Shows, type ShowsTarget, type TargetChange, type TargetsEe, type ToolContext } from 'eigen-sdk/official'
import { bindTestHost } from 'eigen-sdk/official/test-kernel'
import type { EeFailureOf, RequireHuman, WebsiteTargets } from '../live'

// Specs using these doubles refuse through toolError: the SDK test host makes it a TestToolError.
bindTestHost()
import type { AppsEe } from './tools'
import type { RepoContract } from './contract'

/** ee answering with a problem (the host's SubstrateError, as a module's test throws it). */
export class FakeEeError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly type: string | null = null,
    readonly body: unknown = null,
  ) {
    super(message)
    this.name = 'FakeEeError'
  }
}

/** No ee on this box (the host's SubstrateUnavailableError). */
export class FakeEeUnavailableError extends Error {
  constructor(detail = 'ENOENT') {
    super(`this eigenEnterprise is not running under ee (/run/ee/control/ee.sock: ${detail})`)
    this.name = 'FakeEeUnavailableError'
  }
}

/** ctx.server.eeFailureOf for the fakes above. */
export const fakeEeFailureOf: EeFailureOf = (err) => {
  if (err instanceof FakeEeUnavailableError) return { kind: 'unavailable', message: err.message }
  if (err instanceof FakeEeError) return { kind: 'server', status: err.status, type: err.type, body: err.body, message: err.message }
  return null
}

/** D11 as the host's requireHuman says it (ctx.hosting.requireHuman), for tool specs. */
export const testRequireHuman: RequireHuman = (ctx: ToolContext, tool: string, where = 'Settings → Hosting') => {
  if (!isDirectHuman(ctx.principal))
    throw toolError('permission_denied', `${tool} changes this server; only a human can do that (ask the owner to do it in ${where})`)
  return `human:${ctx.principal.id}`
}

/** The hostname-target rule's plain sentence (the host's HostTargetError). */
export class FakeTargetError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'FakeTargetError'
  }
}

const describeShows = (s: Shows): string =>
  s.kind === 'console' ? 'the console' : s.kind === 'site' ? 'the company website' : s.kind === 'app' ? `the app ${s.app}` : s.kind === 'calls' ? 'calls' : 'nothing'
const sameShows = (a: Shows, b: Shows) => a.kind === b.kind && (a.kind !== 'app' || (b.kind === 'app' && a.app === b.app))
/** What ee serves on a host (ctx.hosting.showsOf: the core's rule, calls and earlier console hosts included). */
export const fakeShowsOf = (status: Pick<EeStatus, 'settings' | 'routes'>, host: string): Shows => {
  const st = status.settings
  if (host === st.consoleHost) return { kind: 'console' }
  if (st.callsHost && host === st.callsHost) return { kind: 'calls' }
  if (st.publicHost && host === st.publicHost) return { kind: 'site' }
  const route = status.routes.find((r) => r.host === host)
  if (!route) return { kind: 'nothing' }
  if (route.workload === 'livekit') return { kind: 'calls' }
  if (route.workload === 'os') return { kind: 'console' }
  return { kind: 'app', app: route.workload }
}

/**
 * The hostname-target rule (ctx.server) as far as the website's specs exercise it: the console and
 * calls hosts are refused, a host switches to the app and the answer says what it showed before.
 * The rule itself is the core's (src/lib/server/domains/targets.ts, its own specs).
 */
export function fakeTargets(): WebsiteTargets {
  const plan = (status: Pick<EeStatus, 'settings' | 'routes'>, host: string, _shows: ShowsTarget) => {
    const before = fakeShowsOf(status, host)
    if (host === status.settings.consoleHost)
      throw new FakeTargetError(`${host} shows the console. Give the console another address first, then ${host} can show something else.`)
    if (before.kind === 'calls') throw new FakeTargetError(`${host} is the calls address: it follows the console address and cannot show anything else.`)
    return { before, moved: null }
  }
  const sentence = (host: string, shows: Shows, before: Shows) =>
    shows.kind === 'nothing'
      ? `${host} no longer shows ${describeShows(before)}.`
      : `${host} now shows ${describeShows(shows)}${before.kind === 'nothing' || sameShows(before, shows) ? '' : ` instead of ${describeShows(before)}`}.`
  const readStatus = async (ee: Pick<TargetsEe, 'status'>) => {
    try {
      return await ee.status()
    } catch (err) {
      if (err instanceof FakeEeUnavailableError)
        throw new FakeTargetError("Changing an address needs the server's deploy agent (ee). This copy of Eigen Enterprise isn't running on a server set up with ee.", { cause: err })
      throw err
    }
  }
  return {
    planTarget: plan,
    readStatus,
    describeShows,
    sameShows,
    isTargetFailure: (err) => err instanceof FakeTargetError,
    setTarget: async (ee, i): Promise<TargetChange> => {
      const status = await readStatus(ee)
      const { before } = plan(status, i.host, i.shows)
      if (sameShows(before, i.shows))
        return { host: i.host, shows: before, before, replaced: null, moved: null, reconcileError: null, changed: false, message: `${i.host} already shows ${describeShows(before)}.` }
      const shows = i.shows
      if (shows.kind === 'nothing') throw new Error('fakeTargets: setTarget to nothing is not exercised here')
      const out = await ee.addDomain({ host: i.host, workload: shows.kind === 'app' ? shows.app : 'os', role: shows.kind === 'console' ? 'console' : shows.kind === 'site' ? 'public' : 'app', author: i.author })
      return { host: i.host, shows, before, replaced: out.replaced, moved: null, reconcileError: out.reconcileError, changed: true, message: sentence(i.host, shows, before) }
    },
    removeTarget: async (ee, i): Promise<TargetChange> => {
      const status = await readStatus(ee)
      const before = fakeShowsOf(status, i.host)
      if (i.expect && !sameShows(before, i.expect))
        throw new FakeTargetError(`${i.host} shows ${describeShows(before)}, not ${describeShows(i.expect)}, so it is not removed here.`)
      if (before.kind === 'nothing') throw new FakeTargetError(`${i.host} shows nothing on this server; there is nothing to remove.`)
      plan(status, i.host, { kind: 'nothing' })
      const out = await ee.removeDomain({ host: i.host, author: i.author })
      const shows: Shows = { kind: 'nothing' }
      return { host: i.host, shows, before, replaced: null, moved: null, reconcileError: out.reconcileError, changed: true, message: sentence(i.host, shows, before) }
    },
  }
}

/** What the website's tool specs give every ee-touching tool set: the fakes above. */
export const fakeServerDeps = () => ({ eeFailureOf: fakeEeFailureOf, targets: fakeTargets(), requireHuman: testRequireHuman, showsOf: fakeShowsOf })

/** Test double for ee's control API (used by the tool and page specs). */

export const FAKE_REV = 'c'.repeat(40)
export const FAKE_CRASH =
  'the app crashed on start (exit status 1, 3 restarts); its start output is in the deploy log'

type Call = { verb: string; input: unknown }

/** ee in memory: records every call; a deploy goes live unless `failHealth`. */
export class FakeEe implements AppsEe {
  calls: Call[] = []
  repoContract: RepoContract = { present: false, contract: null, gap: null, error: null }
  failHealth = false
  workloads: EeStatus['workloads'] = []
  routes: EeStatus['routes'] = [{ host: 'os.ee.localhost', workload: 'os' }]
  journal: EeEvent[] = []
  secretNames: Record<string, string[]> = {}
  consoleHost = 'os.ee.localhost'
  deployRecords: EeDeploy[] = []
  deployLines: Record<string, string[]> = {}
  repoFiles = ['package.json', 'server.js', 'README.md']

  async status(): Promise<EeStatus> {
    return {
      appliedRev: 'x',
      desiredRev: 'x',
      lastReconcileError: null,
      settings: {
        consoleHost: this.consoleHost,
        publicHost: null,
        acmeEmail: null,
        callsHost: null,
      },
      certificates: [],
      claims: null,
      hostedAddress: null,
      routes: this.routes,
      workloads: this.workloads.map((w) => ({ ...w, secrets: this.secretNames[w.name] ?? [] })),
      events: this.journal.slice(-50),
    }
  }
  async catalog() {
    return {
      runtimes: { node: ['22'], static: [] },
      services: ['postgres', 'kernel', 'files'],
      capabilities: [],
    }
  }
  async fetchSource(i: Parameters<AppsEe['fetchSource']>[0]) {
    this.calls.push({ verb: 'fetchSource', input: i })
    return { mirror: `sources/${i.name}.git`, ref: i.ref, rev: FAKE_REV }
  }
  async sourceContract(i: { name: string; rev: string }) {
    this.calls.push({ verb: 'sourceContract', input: i })
    return this.repoContract
  }
  /** Files in the mirror at FAKE_REV (sourceTree / sourceFile). */
  tree: Record<string, string> = {}
  async sourceTree(i: { name: string; rev: string; depth: number }) {
    this.calls.push({ verb: 'sourceTree', input: i })
    return {
      entries: Object.entries(this.tree).map(([path, c]) => ({
        path,
        type: 'blob' as const,
        size: c.length,
      })),
      truncated: false,
    }
  }
  async sourceFile(i: { name: string; rev: string; path: string }) {
    this.calls.push({ verb: 'sourceFile', input: i })
    const content = this.tree[i.path]
    if (content === undefined) throw new Error(`FakeEe: no file ${i.path}`)
    return { path: i.path, size: content.length, content }
  }
  async createApp(i: Parameters<AppsEe['createApp']>[0]) {
    this.calls.push({ verb: 'createApp', input: i })
    const release = `${i.source.rev.slice(0, 16)}${i.contract ? '-abcd1234' : ''}`
    const ev = (type: string, message: string): EeEvent => ({
      id: String(this.journal.length),
      time: '2026-10-20T10:00:00Z',
      type,
      workload: i.name,
      message,
      data: {},
    })
    this.journal.push(ev('deploy.started', 'starting'))
    this.workloads = [
      ...this.workloads.filter((w) => w.name !== i.name),
      {
        name: i.name,
        tier: 'app',
        source: i.source,
        deploy: i.deploy,
        contract: i.contract ?? null,
        secrets: [],
        declaredSecrets: i.secrets,
        live: this.failHealth ? null : { release, slot: 'a' },
        lastError: this.failHealth ? FAKE_CRASH : null,
      },
    ]
    this.journal.push(
      this.failHealth ? ev('deploy.failed', 'health') : ev('deploy.succeeded', 'live'),
    )
    const id = `0000000${this.deployRecords.length}-0000-4000-8000-000000000000`
    const at = new Date().toISOString()
    this.deployRecords.push({
      id,
      workload: i.name,
      release,
      status: this.failHealth ? 'failed' : 'live',
      stage: this.failHealth ? 'failed' : 'live',
      stages: (this.failHealth
        ? (['fetching', 'building', 'starting', 'health', 'failed'] as const)
        : (['fetching', 'building', 'starting', 'health', 'live'] as const)
      ).map((stage) => ({ stage, at })),
      startedAt: at,
      endedAt: at,
      error: this.failHealth ? FAKE_CRASH : null,
    })
    this.deployLines[id] = this.failHealth
      ? [
          '$ npm install --omit=dev',
          'added 57 packages in 3s',
          "Error: Cannot find module '/var/lib/ee/workloads/shop/releases/x/index.js'",
          "  code: 'MODULE_NOT_FOUND'",
        ]
      : ['$ npm install --omit=dev', 'added 57 packages in 3s', 'listening on 4100']
    return {
      rev: 's1',
      reconcileError: this.failHealth ? 'reconcile finished with errors: <raw>' : null,
    }
  }
  async addDomain(i: Parameters<AppsEe['addDomain']>[0]) {
    this.calls.push({ verb: 'addDomain', input: i })
    // ee moves an existing host and names what it showed before (ee/src/domains.ts setDomain).
    const previous = this.routes.find((r) => r.host === i.host)?.workload ?? null
    this.routes = [...this.routes.filter((r) => r.host !== i.host), { host: i.host, workload: i.workload }]
    return { rev: 's2', reconcileError: null, replaced: previous !== null && previous !== i.workload ? previous : null }
  }
  async removeDomain(i: { host: string; author: string }) {
    this.calls.push({ verb: 'removeDomain', input: i })
    this.routes = this.routes.filter((r) => r.host !== i.host)
    return { rev: 's4', reconcileError: null }
  }
  async setSecret(i: Parameters<AppsEe['setSecret']>[0]) {
    this.calls.push({ verb: 'setSecret', input: i })
    this.secretNames[i.workload] = [...(this.secretNames[i.workload] ?? []), i.name]
    this.secretValues[`${i.workload}/${i.name}`] = i.value
    return { ok: true as const, reconcileError: null }
  }
  secretValues: Record<string, string> = {}
  async revealSecret(i: Parameters<AppsEe['revealSecret']>[0]) {
    this.calls.push({ verb: 'revealSecret', input: i })
    const value = this.secretValues[`${i.workload}/${i.name}`]
    if (value === undefined) throw new Error(`FakeEe: ${i.workload} has no secret ${i.name}`)
    return { value }
  }
  async deleteSecret(i: Parameters<AppsEe['deleteSecret']>[0]) {
    this.calls.push({ verb: 'deleteSecret', input: i })
    this.secretNames[i.workload] = (this.secretNames[i.workload] ?? []).filter((n) => n !== i.name)
    delete this.secretValues[`${i.workload}/${i.name}`]
    return { ok: true as const, reconcileError: null }
  }
  async events(workload: string) {
    return { workload, events: this.journal.filter((e) => e.workload === workload) }
  }
  async deploys(workload: string) {
    return {
      workload,
      deploys: this.deployRecords.filter((d) => d.workload === workload).reverse(),
    }
  }
  async deployLog(id: string) {
    const deploy = this.deployRecords.find((d) => d.id === id)
    if (!deploy) throw new FakeEeError(404, `no deploy ${id}`, 'urn:ee:error', null)
    return { deploy, lines: this.deployLines[id] ?? [] }
  }
  async sourceFiles(i: { name: string; rev: string }) {
    this.calls.push({ verb: 'sourceFiles', input: i })
    return { files: this.repoFiles, truncated: false }
  }
  async logs(workload: string) {
    return { workload, lines: ['listening on 4100'] }
  }
  async removeApp(i: { name: string; author: string }) {
    this.calls.push({ verb: 'removeApp', input: i })
    this.workloads = this.workloads.filter((w) => w.name !== i.name)
    return { rev: 's3', reconcileError: null }
  }
}

/** ee's control-API transport (the core's EeTransport), as the specs fake it. */
export type EeTransport = (method: string, path: string, body?: unknown) => Promise<{ status: number; data: unknown }>

/**
 * ee over a fake transport, for the specs that check the exact control-API calls a tool makes: the
 * core's EeClient paths and bodies for the verbs the website's hosting and GitHub tools use; a
 * status ≥ 400 is a FakeEeError with ee's `detail`, as the core's client throws its SubstrateError.
 */
export function transportEe(transport: EeTransport): Pick<
  ModuleEe,
  'status' | 'events' | 'backups' | 'addDomain' | 'removeDomain' | 'removeApp' | 'setSecret' | 'fetchSource' | 'createApp' | 'deploy'
> {
  const call = async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
    const { status, data } = await transport(method, path, body)
    if (status >= 400) {
      const problem = data as { detail?: string; type?: string } | null
      throw new FakeEeError(status, problem?.detail ?? `HTTP ${status}`, problem?.type ?? null, data)
    }
    return data as T
  }
  return {
    status: () => call('GET', '/v1/status'),
    events: (workload) => call('GET', `/v1/events?${new URLSearchParams({ workload })}`),
    backups: () => call('GET', '/v1/backups'),
    addDomain: (i) => call('POST', '/v1/domains', i),
    removeDomain: (i) => call('DELETE', '/v1/domains', i),
    removeApp: (i) => call('DELETE', '/v1/apps', i),
    setSecret: (i) => call('POST', '/v1/secrets', i),
    fetchSource: (i) => call('POST', '/v1/sources/fetch', i),
    createApp: (i) => call('POST', '/v1/apps', i),
    deploy: (i) => call('POST', '/v1/deploy', i),
  }
}
