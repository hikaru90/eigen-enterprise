import { request } from 'node:http'
import { z } from 'zod'
import { CHROMIUM_EXECUTABLE, PLAYWRIGHT_CORE } from '../capabilities.ts'
import { PATHS } from '../paths.ts'
import { BROWSER_LINK, ensureSandboxNet, type PreviewNet } from '../preview-net.ts'
import { mustRun, type System } from '../system.ts'
import { BROWSER_PROBLEM, BrowserProblem, signedInSites, webUrl, type SignedInSite } from './worker.ts'

/**
 * The co-workers' browser: one headless Chromium per server, for one co-worker at a time, in a unit
 * of its own (user ee-browser, a memory cap, its own network namespace: the public internet only,
 * never this server or a private range, whatever a name resolves to or a page redirects to —
 * preview-net.ts). Each co-worker has a profile directory; a unit sees only its own co-worker's.
 * The others wait in line; an idle browser closes. Who may take control is the kernel's to check
 * (src/lib/server/coworker-browser); what control means is the worker's (worker.ts).
 *
 *   GET  /v1/browser                → BrowserStatus
 *   POST /v1/browser/<co-worker>/<op>  the worker's operations, plus:
 *        open { url }                 starts the browser (409 urn:ee:browser_busy { position } when it is not free in time)
 *        request-sign-in { url, reason } · take { person, url? } · close {} · sign-out { site? }
 *
 * Nothing about a page, and nothing a person does in it, reaches the journal.
 */
export const BROWSER_USER = 'ee-browser'
export const BROWSER_UNIT = 'ee-browser'
export const BROWSER_BUSY = 'urn:ee:browser_busy'
export const BROWSER_UNAVAILABLE = 'urn:ee:browser_unavailable'
const RUNTIME_DIR = '/run/ee-browser'
const SOCKET = `${RUNTIME_DIR}/worker.sock`
const PROFILES = `${PATHS.browser}/profiles`
const REQUESTS = `${PATHS.browser}/requests.json`
/** A normal page takes 200–350 MB (measured 2026-12-30 with the pinned build); a heavy one is stopped, not the server. */
const MEMORY_MAX = '1024M'
const NODE = `${PATHS.runtimes}/node-22/bin/node`
/** Nothing the browser runs may even see these (company state, secrets, other sockets). /var/lib/ee is replaced whole. */
const INACCESSIBLE = ['/etc/ee', '/run/ee', '/var/lib/ee-state', '/var/lib/postgresql', '/var/lib/caddy', '/run/postgresql', '/run/caddy', '/run/dbus', '/run/credentials']

export const COWORKER_ID = /^[A-Za-z0-9_-]{1,64}$/

export class BrowserServiceError extends Error {
  constructor(
    readonly status: number,
    readonly type: string,
    message: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message)
  }
}

const signInRequest = z.object({ url: z.string().min(1).max(4096), reason: z.string().max(500), at: z.string().max(40) }).strict()
const signInRequests = z.record(z.string().regex(COWORKER_ID), signInRequest)
export type SignInRequest = z.infer<typeof signInRequest>

export type BrowserStatus = {
  active: { coworker: string; since: string; controlledBy: string | null } | null
  /** Who waits for the browser, first in line first. */
  waiting: string[]
  coworkers: Array<{ coworker: string; sites: SignedInSite[]; request: SignInRequest | null }>
}

export type WorkerReply = { status: number; data: unknown }

export type BrowserServiceDeps = {
  sys: System
  emit(type: string, message: string, data: Record<string, unknown>): Promise<void>
  net(sys: System): Promise<PreviewNet>
  /** One operation of the running worker, over its socket. */
  call(op: string, body: unknown): Promise<WorkerReply>
  /** How long `open` waits in line before it answers busy. */
  waitMs: number
  idleMs: number
  /** Idle limit while a person has control (counted from what they last did). */
  controlIdleMs: number
}

type Active = { coworker: string; since: Date; lastUsed: number; controlledBy: string | null; ready: Promise<void> }

const PERSON = z.string().regex(COWORKER_ID)
const takeInput = z.object({ person: PERSON, url: z.string().min(1).max(4096).optional() }).strict()
const requestInput = z.object({ url: z.string().min(1).max(4096), reason: z.string().max(500) }).strict()
const signOutInput = z.object({ site: z.string().min(1).max(253).optional() }).strict()
/** The operations passed to the running worker as they are (it checks their input). */
const PASSED = new Set(['read', 'inspect', 'click', 'type', 'choose', 'upload', 'download', 'frame', 'input'])

export class BrowserService {
  private readonly d: BrowserServiceDeps
  private active: Active | null = null
  /** The `open` calls waiting right now, first in line first. */
  private line: Array<{ coworker: string }> = []

  constructor(deps: Pick<BrowserServiceDeps, 'sys' | 'emit'> & Partial<BrowserServiceDeps>) {
    this.d = {
      net: (sys) => ensureSandboxNet(sys, BROWSER_LINK),
      call: (op, body) => workerCall(SOCKET, op, body),
      waitMs: 45_000,
      idleMs: 5 * 60_000,
      controlIdleMs: 15 * 60_000,
      ...deps,
    }
  }

  private get now(): number {
    return this.d.sys.now().getTime()
  }

  async status(): Promise<BrowserStatus> {
    const requests = await this.requests()
    const listed = await this.d.sys.run('ls', ['-1', PROFILES])
    const known = listed.code === 0 ? listed.stdout.split('\n').filter((n) => COWORKER_ID.test(n)) : []
    const ids = [...new Set([...known, ...Object.keys(requests)])].sort()
    return {
      active: this.active ? { coworker: this.active.coworker, since: this.active.since.toISOString(), controlledBy: this.active.controlledBy } : null,
      waiting: this.line.map((w) => w.coworker),
      coworkers: await Promise.all(ids.map(async (coworker) => ({ coworker, sites: await this.sites(coworker), request: requests[coworker] ?? null }))),
    }
  }

  async run(coworker: string, op: string, raw: unknown): Promise<unknown> {
    if (!COWORKER_ID.test(coworker)) throw new BrowserServiceError(400, BROWSER_PROBLEM.invalid, 'not a co-worker id')
    if (PASSED.has(op)) return this.pass(coworker, op, raw)
    switch (op) {
      case 'open':
        await this.acquire(coworker, this.d.waitMs)
        return this.pass(coworker, 'open', raw)
      case 'request-sign-in': {
        const i = input(requestInput, raw)
        await this.saveRequests({ ...(await this.requests()), [coworker]: { url: webUrl(i.url), reason: i.reason, at: this.d.sys.now().toISOString() } })
        return { ok: true }
      }
      case 'take':
        return this.take(coworker, input(takeInput, raw))
      case 'hand-back':
        return this.handBack(coworker, raw)
      case 'close':
        input(z.object({}).strict(), raw)
        if (this.active?.coworker === coworker) {
          if (this.active.controlledBy) throw new BrowserServiceError(409, BROWSER_PROBLEM.held, 'a person has control of the browser right now')
          await this.stop('closed')
        }
        return { ok: true }
      case 'sign-out':
        return this.signOut(coworker, input(signOutInput, raw).site)
    }
    throw new BrowserServiceError(404, 'about:blank', `no browser operation ${op}`)
  }

  // ─── One browser, in turn ───────────────────────────────────────────────

  /** For a person (signing a co-worker in or out): a free browser is theirs at once, a busy one is told at once. */
  private async acquireForPerson(coworker: string): Promise<void> {
    if (this.active && this.active.coworker !== coworker) throw new BrowserServiceError(409, BROWSER_BUSY, 'another co-worker is using the browser right now; try again in a few minutes')
    return this.active ? this.active.ready : this.begin(coworker)
  }

  /** Makes the browser this co-worker's: it is already, or they wait in line for up to `waitMs`. */
  private async acquire(coworker: string, waitMs: number): Promise<void> {
    const until = this.now + waitMs
    const place = { coworker }
    this.line.push(place)
    try {
      for (;;) {
        if (this.active?.coworker === coworker) return await this.active.ready
        if (!this.active && this.line[0] === place) return await this.begin(coworker)
        if (this.now >= until) {
          const position = this.line.indexOf(place) + 1
          throw new BrowserServiceError(409, BROWSER_BUSY, `another co-worker is using the browser and you were number ${position} in line; try again in a few minutes`, { position })
        }
        await this.d.sys.sleep(500)
      }
    } finally {
      this.line = this.line.filter((w) => w !== place)
    }
  }

  /** Only while none is active; the slot is taken before the first await, so nobody else starts one meanwhile. */
  private begin(coworker: string): Promise<void> {
    const active: Active = { coworker, since: this.d.sys.now(), lastUsed: this.now, controlledBy: null, ready: Promise.resolve() }
    this.active = active
    active.ready = this.launch(coworker).catch(async (err: unknown) => {
      await this.d.sys.run('systemctl', ['stop', `${BROWSER_UNIT}.service`])
      if (this.active === active) this.active = null
      throw err
    })
    return active.ready
  }

  private async launch(coworker: string): Promise<void> {
    const { sys } = this.d
    for (const path of [CHROMIUM_EXECUTABLE, PLAYWRIGHT_CORE]) {
      if (!(await sys.exists(path))) throw new BrowserServiceError(503, BROWSER_UNAVAILABLE, `the browser is not installed on this server (${path}); update eigenEnterprise to install it`)
    }
    const net = await this.d.net(sys)
    const profile = `${PROFILES}/${coworker}`
    // Traversable, never listable: the browser's user reaches the one directory it is given.
    await sys.mkdirp(PROFILES, 0o711)
    await mustRun(sys, 'chmod', ['711', PATHS.browser, PROFILES])
    if (!(await sys.exists(profile))) await mustRun(sys, 'install', ['-d', '-m', '0700', '-o', BROWSER_USER, '-g', BROWSER_USER, profile])
    await sys.run('systemctl', ['reset-failed', `${BROWSER_UNIT}.service`])
    await mustRun(sys, 'systemd-run', [
      '--collect',
      '--quiet',
      `--unit=${BROWSER_UNIT}`,
      '-p', `NetworkNamespacePath=/run/netns/${BROWSER_LINK.netns}`,
      '-p', `BindReadOnlyPaths=${net.resolvConf}:${net.resolvTarget}`,
      '-p', `User=${BROWSER_USER}`,
      '-p', `Group=${BROWSER_USER}`,
      '-p', 'NoNewPrivileges=yes',
      '-p', 'CapabilityBoundingSet=',
      '-p', 'ProtectSystem=strict',
      '-p', 'ProtectHome=yes',
      '-p', 'ProtectProc=invisible',
      '-p', 'PrivateTmp=yes',
      '-p', 'PrivateDevices=yes',
      '-p', 'UMask=0077',
      // All of /var/lib/ee is hidden, then this one profile put back: no other co-worker's sign-ins are there to read.
      '-p', `TemporaryFileSystem=${PATHS.root}:ro`,
      '-p', `BindPaths=${profile}`,
      '-p', `InaccessiblePaths=${INACCESSIBLE.map((p) => `-${p}`).join(' ')}`,
      '-p', `RuntimeDirectory=${RUNTIME_DIR.slice('/run/'.length)}`,
      '-p', 'RuntimeDirectoryMode=0700',
      '-p', `MemoryMax=${MEMORY_MAX}`,
      '-p', 'MemorySwapMax=0',
      '-p', 'TasksMax=512',
      '-p', 'TimeoutStopSec=20',
      '-p', 'KillMode=mixed',
      '-E', 'HOME=/tmp',
      NODE,
      '/opt/ee/ee.mjs',
      'browser-worker',
      '--profile', profile,
      '--socket', SOCKET,
    ])
    const deadline = this.now + 30_000
    for (;;) {
      if (await this.d.call('status', {}).then((r) => r.status === 200, () => false)) break
      if (!(await this.unitRuns())) throw new BrowserServiceError(502, BROWSER_PROBLEM.failed, 'the browser stopped while it started')
      if (this.now >= deadline) throw new BrowserServiceError(502, BROWSER_PROBLEM.failed, 'the browser did not start within 30 seconds')
      await sys.sleep(250)
    }
    await this.d.emit('browser.started', `browser started for co-worker ${coworker}`, { coworker })
  }

  private async unitRuns(): Promise<boolean> {
    const state = (await this.d.sys.run('systemctl', ['is-active', `${BROWSER_UNIT}.service`])).stdout.trim()
    return state === 'active' || state === 'activating'
  }

  private async stop(why: string): Promise<void> {
    const active = this.active
    if (!active) return
    await mustRun(this.d.sys, 'systemctl', ['stop', `${BROWSER_UNIT}.service`])
    if (this.active === active) this.active = null
    await this.d.emit('browser.stopped', `browser of co-worker ${active.coworker} ${why}`, { coworker: active.coworker })
  }

  /** One operation of this co-worker's running browser. */
  private async pass(coworker: string, op: string, body: unknown): Promise<unknown> {
    const active = this.active
    if (active?.coworker !== coworker) throw new BrowserServiceError(409, BROWSER_PROBLEM.noPage, 'your browser is closed; open a page first')
    await active.ready
    // Watching is not using: a forgotten tab must not keep the browser from the others.
    if (op !== 'frame') active.lastUsed = this.now
    let reply: WorkerReply
    try {
      reply = await this.d.call(op, body)
    } catch {
      if (await this.unitRuns()) throw new BrowserServiceError(502, BROWSER_PROBLEM.failed, 'the browser does not answer')
      if (this.active === active) {
        this.active = null
        await this.d.emit('browser.stopped', `browser of co-worker ${coworker} stopped by itself`, { coworker })
      }
      throw new BrowserServiceError(502, BROWSER_PROBLEM.failed, 'the browser stopped (a page may have needed too much memory); open the page again')
    }
    if (op !== 'frame') active.lastUsed = this.now
    if (reply.status === 200) return reply.data
    const p = reply.data as { type?: string; title?: string } | null
    throw new BrowserServiceError(reply.status, p?.type ?? BROWSER_PROBLEM.failed, p?.title ?? 'the browser failed')
  }

  // ─── Signing in and out ─────────────────────────────────────────────────

  private async take(coworker: string, i: { person: string; url?: string }): Promise<{ controlledBy: string }> {
    const running = this.active?.coworker === coworker
    if (this.active?.controlledBy && running && this.active.controlledBy !== i.person) {
      throw new BrowserServiceError(409, BROWSER_PROBLEM.held, 'another person has control of the browser')
    }
    // Where they said, else the page the co-worker asked to be signed in to, else what it has open.
    const url = i.url ?? (await this.requests())[coworker]?.url
    if (!running && !url) throw new BrowserServiceError(409, BROWSER_PROBLEM.noPage, 'the browser is closed; name the address to open')
    await this.acquireForPerson(coworker)
    if (url && this.active?.controlledBy !== i.person) await this.pass(coworker, 'open', { url })
    await this.pass(coworker, 'take', { person: i.person })
    this.active!.controlledBy = i.person
    await this.d.emit('browser.control_taken', `a person took control of co-worker ${coworker}'s browser`, { coworker, person: i.person })
    return { controlledBy: i.person }
  }

  private async handBack(coworker: string, raw: unknown): Promise<unknown> {
    const i = input(z.object({ person: PERSON }).strict(), raw)
    const out = await this.pass(coworker, 'hand-back', i)
    await this.returned(coworker, i.person)
    return out
  }

  private async returned(coworker: string, by: string): Promise<void> {
    if (this.active) this.active.controlledBy = null
    const { [coworker]: _done, ...rest } = await this.requests()
    await this.saveRequests(rest)
    await this.d.emit('browser.control_returned', `co-worker ${coworker} has its browser back`, { coworker, person: by })
  }

  /** One site (its cookies and storage), or without one everything: the whole profile is deleted. */
  private async signOut(coworker: string, site: string | undefined): Promise<{ ok: true }> {
    if (site === undefined) {
      if (this.active?.coworker === coworker) await this.stop('signed out everywhere')
      await this.d.sys.remove(`${PROFILES}/${coworker}`)
    } else {
      const running = this.active?.coworker === coworker
      await this.acquireForPerson(coworker)
      await this.pass(coworker, 'sign-out', { site })
      if (!running) await this.stop('closed after signing out')
    }
    await this.d.emit('browser.signed_out', `co-worker ${coworker} signed out of ${site ?? 'every site'}`, { coworker, site: site ?? null })
    return { ok: true }
  }

  /** The profile belongs to the sandboxed user, so its file is data to check, and its content never lands in an error. */
  private async sites(coworker: string): Promise<SignedInSite[]> {
    const path = `${PROFILES}/${coworker}/sites.json`
    const kind = await this.d.sys.run('stat', ['-c', '%F', '--', path])
    if (kind.code !== 0) return []
    let parsed: ReturnType<typeof signedInSites.safeParse> | null = null
    if (kind.stdout.trim() === 'regular file') {
      try {
        parsed = signedInSites.safeParse(JSON.parse((await this.d.sys.readFile(path)) ?? '[]'))
      } catch {
        parsed = null
      }
    }
    if (!parsed?.success) throw new BrowserServiceError(500, BROWSER_PROBLEM.failed, `the list of signed-in sites of co-worker ${coworker} is damaged; sign it out everywhere`)
    return parsed.data
  }

  private async requests(): Promise<Record<string, SignInRequest>> {
    const raw = await this.d.sys.readFile(REQUESTS)
    return raw === null ? {} : signInRequests.parse(JSON.parse(raw))
  }

  private async saveRequests(all: Record<string, SignInRequest>): Promise<void> {
    await this.d.sys.mkdirp(PATHS.browser, 0o711)
    await this.d.sys.writeFile(REQUESTS, JSON.stringify(all), 0o600)
  }

  // ─── Lifecycle ──────────────────────────────────────────────────────────

  /** Every minute: close a browser nobody used for a while; a person who left gives control back first. */
  async sweep(): Promise<void> {
    const active = this.active
    if (!active) return
    if (this.now - active.lastUsed < (active.controlledBy ? this.d.controlIdleMs : this.d.idleMs)) return
    if (active.controlledBy) {
      const by = active.controlledBy
      await this.pass(active.coworker, 'hand-back', {})
      await this.returned(active.coworker, by)
    }
    await this.stop('closed: idle')
  }

  /** ee start: a browser from before is closed (its sign-ins stay in the profile). */
  async wipe(): Promise<void> {
    await this.d.sys.run('systemctl', ['stop', `${BROWSER_UNIT}.service`])
    if (await this.unitRuns()) throw new Error(`${BROWSER_UNIT}.service is still running after systemctl stop`)
    this.active = null
  }
}

function input<T>(schema: z.ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw)
  if (!parsed.success) throw new BrowserServiceError(400, BROWSER_PROBLEM.invalid, parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '))
  return parsed.data
}

function workerCall(socketPath: string, op: string, body: unknown): Promise<WorkerReply> {
  const text = JSON.stringify(body)
  return new Promise((resolve, reject) => {
    const req = request(
      { socketPath, path: `/${op}`, method: 'POST', timeout: 120_000, headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) } },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('error', reject)
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode ?? 500, data: JSON.parse(Buffer.concat(chunks).toString('utf8')) })
          } catch (err) {
            reject(err as Error)
          }
        })
      },
    )
    req.on('timeout', () => req.destroy(new Error('the browser worker did not answer in time')))
    req.on('error', reject)
    req.end(text)
  })
}

/** What one browser call may carry: an upload of 25 MB as base64. */
export const BROWSER_BODY_MAX = 36_000_000
const BROWSER_PATH = /^(GET|POST) \/v1\/browser(?:\/([^/]+)\/([a-z-]+))?$/

/** The browser verbs of the control API (daemon.ts). */
export async function browserRoute(svc: BrowserService, route: string, readBody: () => Promise<unknown>): Promise<WorkerReply | null> {
  const m = BROWSER_PATH.exec(route)
  if (!m) return null
  const [, method, coworker, op] = m
  try {
    if (method === 'GET' && !coworker) return { status: 200, data: await svc.status() }
    if (method === 'POST' && coworker && op) return { status: 200, data: await svc.run(coworker, op, await readBody()) }
    return null
  } catch (err) {
    if (err instanceof BrowserServiceError) return { status: err.status, data: { type: err.type, title: err.message, detail: err.message, ...err.extra } }
    if (err instanceof BrowserProblem) return { status: err.status, data: { type: err.type, title: err.message, detail: err.message } }
    throw err
  }
}
