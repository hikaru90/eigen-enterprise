import type { RunResult, System } from './system.ts'
import { createHash, randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer, request, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { controlHandler, Ee } from './daemon.ts'
import { DeployRun, forgetDeploys } from './deploys.ts'
import { fleetHost } from './fleet/host.ts'
import { emptyJournal } from './journal.ts'
import { PATHS } from './paths.ts'
import { PreviewBox } from './preview-test-box.ts'
import { SecretStore } from './secret-store.ts'

/** Minimal box for the control verbs: files in memory, ssh-keygen writes a pair. */
class FakeSystem implements System {
  files = new Map<string, string>()
  /** Files at the rev a mirror is asked about (git ls-tree / git show). */
  gitTree: Record<string, string> = {}
  symlinks = new Set<string>()
  /** git grep -F: text → the files holding it. */
  grep: Record<string, string[]> = {}
  async readFile(p: string) {
    return this.files.get(p) ?? null
  }
  async writeFile(p: string, c: string) {
    this.files.set(p, c)
  }
  async mkdirp() {}
  async exists(p: string) {
    return this.files.has(p)
  }
  async remove(p: string) {
    for (const k of [...this.files.keys()]) if (k === p || k.startsWith(p + '/')) this.files.delete(k)
  }
  async sha256File(): Promise<string> {
    throw new Error('unused')
  }
  async run(cmd: string, args: string[]): Promise<RunResult> {
    if (cmd === 'ssh-keygen') {
      const f = args[args.indexOf('-f') + 1]!
      this.files.set(f, 'PRIVATE-KEY-MATERIAL')
      this.files.set(`${f}.pub`, 'ssh-ed25519 AAAAPUB ee-deploy\n')
    }
    if (cmd === 'git' && args.includes('grep')) {
      const text = args[args.indexOf('-e') + 1]!
      const rev = args.at(-1)!
      const files = this.grep[text] ?? []
      return { code: files.length ? 0 : 1, stdout: files.map((f) => `${rev}:${f}\0`).join(''), stderr: '' }
    }
    if (cmd === 'git' && args.includes('rev-parse')) return { code: 0, stdout: `${'a'.repeat(40)}\n`, stderr: '' }
    if (cmd === 'git' && args.includes('ls-tree') && args.includes('-r')) {
      if (args.includes('--name-only')) {
        return { code: 0, stdout: Object.keys(this.gitTree).join('\n') + '\n', stderr: '' }
      }
      // ls-tree -r -t --long <rev>: every blob and the trees above them.
      const dirs = new Set<string>()
      for (const p of Object.keys(this.gitTree)) {
        const parts = p.split('/')
        for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'))
      }
      const lines = [
        ...[...dirs].map((d) => `040000 tree ${'0'.repeat(40)}       -\t${d}`),
        ...Object.entries(this.gitTree).map(([p, c]) => `100644 blob ${'1'.repeat(40)} ${Buffer.byteLength(c)}\t${p}`),
      ]
      return { code: 0, stdout: lines.join('\n') + '\n', stderr: '' }
    }
    if (cmd === 'git' && args.includes('ls-tree') && args.includes('--long')) {
      const path = args.at(-1)!
      const c = this.gitTree[path]
      if (c === undefined) return { code: 0, stdout: '', stderr: '' }
      const mode = this.symlinks.has(path) ? '120000' : '100644'
      return { code: 0, stdout: `${mode} blob ${'1'.repeat(40)} ${Buffer.byteLength(c)}\t${path}\n`, stderr: '' }
    }
    if (cmd === 'git' && args.includes('cat-file')) {
      const path = args.at(-1)!.split(':')[1]!
      return { code: 0, stdout: this.gitTree[path] ?? '', stderr: '' }
    }
    if (cmd === 'git' && args.includes('ls-tree')) {
      const path = args.at(-1)!
      return { code: 0, stdout: path in this.gitTree ? `${path}\n` : '', stderr: '' }
    }
    if (cmd === 'git' && args.includes('show')) {
      const path = args.at(-1)!.split(':')[1]!
      return { code: 0, stdout: this.gitTree[path] ?? '', stderr: '' }
    }
    if (cmd === 'git') return { code: 0, stdout: `${'a'.repeat(40)}\trefs/heads/main\n`, stderr: '' }
    return { code: 0, stdout: '', stderr: '' }
  }
  /** Per-path answers of the OS on 127.0.0.1 (null: everything answers 2xx). */
  httpPaths: Record<string, boolean> | null = null
  async httpOk(_port: number, path: string) {
    return this.httpPaths ? (this.httpPaths[path] ?? false) : true
  }
  async caddyLoad() {}
  async sleep() {}
  now() {
    return new Date('2026-10-20T00:00:00Z')
  }
}

let server: Server | null = null
let dir: string | null = null
afterEach(async () => {
  await new Promise((r) => (server ? server.close(r) : r(null)))
  if (dir) await rm(dir, { recursive: true, force: true })
  server = null
})

async function start() {
  const sys = new FakeSystem()
  sys.files.set(PATHS.masterKey, randomBytes(32).toString('base64'))
  const ee = new Ee(sys, await SecretStore.open(sys))
  ee.journal = emptyJournal()
  dir = await mkdtemp(join(tmpdir(), 'ee-ctl-'))
  const socketPath = join(dir, 'ee.sock')
  server = createServer(controlHandler(ee))
  await new Promise<void>((r) => server!.listen(socketPath, r))
  const call = (method: string, path: string, body?: unknown) =>
    new Promise<{ status: number; data: unknown }>((resolve, reject) => {
      const text = body === undefined ? '' : JSON.stringify(body)
      const req = request({ socketPath, path, method, headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) } }, (res) => {
        let raw = ''
        res.on('data', (d) => (raw += String(d)))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, data: raw ? JSON.parse(raw) : null }))
      })
      req.on('error', reject)
      req.end(text)
    })
  return { sys, ee, call }
}

describe('control API: claim links (ee claim-link)', () => {
  it('mints a link only while eigenEnterprise says nobody claimed the company', async () => {
    const { sys, ee, call } = await start()
    sys.httpPaths = { '/api/claim/open': true, '/api/health': true }
    vi.spyOn(ee.repo, 'read').mockResolvedValue({ settings: { consoleHost: 'os.kindred.test' } } as never)
    vi.spyOn(ee, 'reconcile').mockResolvedValue(undefined as never)
    const ok = await call('POST', '/v1/claim', { author: 'root' })
    expect(ok.status).toBe(200)
    expect((ok.data as { url: string }).url).toMatch(/\/claim\?token=/)
    expect(ee.secrets.all()['os']?.['EE_CLAIM_TOKEN_HASH']).toMatch(/^[0-9a-f]{64}$/)
  })

  it('refuses once the company has an owner, and stores nothing', async () => {
    const { sys, ee, call } = await start()
    sys.httpPaths = { '/api/claim/open': false, '/api/health': true }
    const r = await call('POST', '/v1/claim', { author: 'root' })
    expect(r.status).toBe(409)
    expect(JSON.stringify(r.data)).toMatch(/already has an owner/)
    expect(ee.secrets.all()['os']?.['EE_CLAIM_TOKEN_HASH']).toBeUndefined()
    expect(ee.journal.events.map((e) => e.type)).not.toContain('claim.issued')
  })

  it('refuses when eigenEnterprise is not answering (cannot tell)', async () => {
    const { sys, call } = await start()
    sys.httpPaths = {}
    const r = await call('POST', '/v1/claim', { author: 'root' })
    expect(r.status).toBe(503)
  })
})

describe('control API: owner link (back in as the owner)', () => {
  it('mints a one-hour link once the company has an owner, and declares its secrets on os', async () => {
    const { sys, ee, call } = await start()
    sys.httpPaths = { '/api/claim/open': false, '/api/health': true }
    vi.spyOn(ee.repo, 'read').mockResolvedValue({ settings: { consoleHost: 'os.kindred.test' }, workloads: [{ name: 'os', secrets: ['A'] }] } as never)
    const change = vi.spyOn(ee, 'change').mockResolvedValue({ rev: 'r', reconcileError: null })
    const r = await call('POST', '/v1/owner-link', { author: 'root' })
    expect(r.status).toBe(200)
    const d = r.data as { url: string; expiresAt: string }
    expect(d.url).toMatch(/^https:\/\/os\.kindred\.test\/owner-link\?token=/)
    expect(new Date(d.expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(60 * 60_000)
    expect(ee.secrets.all()['os']?.['EE_OWNER_LINK_HASH']).toMatch(/^[0-9a-f]{64}$/)
    expect(change).toHaveBeenCalledWith('secret: os declares EE_OWNER_LINK_HASH, EE_OWNER_LINK_EXPIRES_AT', 'root', expect.any(Function))
    expect(ee.journal.events.map((e) => e.type)).toContain('owner_link.issued')
  })

  it('a second link only re-deploys (the secrets are declared already)', async () => {
    const { sys, ee, call } = await start()
    sys.httpPaths = { '/api/claim/open': false, '/api/health': true }
    vi.spyOn(ee.repo, 'read').mockResolvedValue({
      settings: { consoleHost: 'os.kindred.test' },
      workloads: [{ name: 'os', secrets: ['EE_OWNER_LINK_HASH', 'EE_OWNER_LINK_EXPIRES_AT'] }],
    } as never)
    const change = vi.spyOn(ee, 'change')
    const reconcile = vi.spyOn(ee, 'reconcile').mockResolvedValue(undefined as never)
    expect((await call('POST', '/v1/owner-link', { author: 'root' })).status).toBe(200)
    expect(change).not.toHaveBeenCalled()
    expect(reconcile).toHaveBeenCalled()
  })

  it('refuses while nobody owns the company (that is a claim link), and stores nothing', async () => {
    const { sys, ee, call } = await start()
    sys.httpPaths = { '/api/claim/open': true, '/api/health': true }
    const r = await call('POST', '/v1/owner-link', { author: 'root' })
    expect(r.status).toBe(409)
    expect(JSON.stringify(r.data)).toMatch(/ee claim-link/)
    expect(ee.secrets.all()['os']?.['EE_OWNER_LINK_HASH']).toBeUndefined()
  })

  it('refuses when eigenEnterprise is not answering (cannot tell)', async () => {
    const { sys, call } = await start()
    sys.httpPaths = {}
    expect((await call('POST', '/v1/owner-link', { author: 'root' })).status).toBe(503)
  })
})

describe('control API: domains and certificates (plan/domains-one-claim.md D1)', () => {
  const release = { kind: 'release', tarball: '/var/lib/ee/releases/x.tar.gz', sha256: 'a'.repeat(64) }
  const state = () => ({
    workloads: [
      { name: 'os', tier: 'system', source: release, env: {}, secrets: [], deploy: { auto: false } },
      { name: 'site', tier: 'app', source: release, env: {}, secrets: [], deploy: { auto: false } },
      { name: 'shop', tier: 'app', source: release, env: {}, secrets: [], deploy: { auto: false } },
    ],
    routes: [
      { host: 'os.example.com', workload: 'os' },
      { host: 'www.example.com', workload: 'site' },
    ],
    settings: { consoleHost: 'os.example.com', publicHost: null, callsHost: 'rtc.os.example.com' },
  })
  /** commit runs the verb's mutation against `state()`; reconcile is a no-op. */
  function committing(ee: Ee) {
    vi.spyOn(ee.repo, 'commit').mockImplementation(async (_m, _a, mutate) => {
      mutate(state() as never)
      return 'r'.repeat(40)
    })
    vi.spyOn(ee, 'reconcile').mockResolvedValue(undefined as never)
  }

  it('POST /v1/domains switches a host and says which workload it replaced (journaled)', async () => {
    const { ee, call } = await start()
    committing(ee)
    const r = await call('POST', '/v1/domains', { host: 'www.example.com', workload: 'shop', role: 'app', author: 'human:u1' })
    expect(r.status).toBe(200)
    expect(r.data).toEqual({ rev: 'r'.repeat(40), reconcileError: null, replaced: 'site' })
    const e = ee.journal.events.find((x) => x.type === 'domain.replaced')
    expect(e).toMatchObject({ workload: 'shop', message: 'www.example.com now shows shop instead of site (set by human:u1)', data: { host: 'www.example.com', previous: 'site', next: 'shop' } })
  })

  it('POST /v1/domains on a new host replaced nothing', async () => {
    const { ee, call } = await start()
    committing(ee)
    const r = await call('POST', '/v1/domains', { host: 'shop.example.com', workload: 'shop', role: 'app', author: 'human:u1' })
    expect(r.data).toMatchObject({ replaced: null })
    expect(ee.journal.events.map((x) => x.type)).not.toContain('domain.replaced')
  })

  it('POST /v1/domains/http changes a website or app host; the console is refused', async () => {
    const { ee, call } = await start()
    committing(ee)
    const r = await call('POST', '/v1/domains/http', { host: 'www.example.com', allow: true, author: 'human:u1' })
    expect(r.status).toBe(200)
    expect(r.data).toEqual({ rev: 'r'.repeat(40), reconcileError: null })
    const refused = await call('POST', '/v1/domains/http', { host: 'os.example.com', allow: true, author: 'human:u1' })
    expect(refused.status).toBeGreaterThanOrEqual(400)
    expect(JSON.stringify(refused.data)).toMatch(/always encrypted/)
  })

  it('GET /v1/status reports a certificate for every host ee serves (routes + calls host)', async () => {
    const { ee, call } = await start()
    vi.spyOn(ee.repo, 'read').mockResolvedValue({ rev: 'x', ...state() } as never)
    const r = await call('GET', '/v1/status')
    expect(r.status).toBe(200)
    const certs = (r.data as { certificates: Array<{ host: string; state: string }> }).certificates
    expect(certs.map((c) => c.host)).toEqual(['os.example.com', 'rtc.os.example.com', 'www.example.com'])
    expect(certs[0]).toEqual({ host: 'os.example.com', state: 'pending', lastError: null, nextRetryAt: null, notAfter: null })
  })

  it('POST /v1/certificates/retry reloads Caddy gracefully for a host ee serves', async () => {
    const { sys, ee, call } = await start()
    vi.spyOn(ee.repo, 'read').mockResolvedValue({ rev: 'x', ...state() } as never)
    const run = vi.spyOn(sys, 'run')
    const r = await call('POST', '/v1/certificates/retry', { host: 'www.example.com', author: 'human:u1' })
    expect(r.status).toBe(200)
    expect(r.data).toEqual({ host: 'www.example.com', reloaded: true })
    expect(run).toHaveBeenCalledWith('systemctl', ['reload', 'caddy.service'], undefined)
    expect(ee.journal.events.map((x) => x.type)).toContain('certificate.retry')
  })

  it('POST /v1/certificates/retry refuses a host ee does not serve (404, plain words) and reloads nothing', async () => {
    const { sys, ee, call } = await start()
    vi.spyOn(ee.repo, 'read').mockResolvedValue({ rev: 'x', ...state() } as never)
    const run = vi.spyOn(sys, 'run')
    const r = await call('POST', '/v1/certificates/retry', { host: 'other.example.com', author: 'human:u1' })
    expect(r.status).toBe(404)
    expect((r.data as { detail: string }).detail).toBe('this server does not serve other.example.com, so it has no certificate to retry; set the domain first')
    expect(run).not.toHaveBeenCalled()
  })

  it('POST /v1/certificates/retry says when the reload failed', async () => {
    const { sys, ee, call } = await start()
    vi.spyOn(ee.repo, 'read').mockResolvedValue({ rev: 'x', ...state() } as never)
    vi.spyOn(sys, 'run').mockResolvedValue({ code: 1, stdout: '', stderr: 'Job for caddy.service failed' })
    const r = await call('POST', '/v1/certificates/retry', { host: 'www.example.com', author: 'human:u1' })
    expect(r.status).toBe(500)
    expect((r.data as { detail: string }).detail).toMatch(/systemctl reload caddy.service failed .*Job for caddy.service failed/)
  })
})

describe('control API: deploy keys', () => {
  it('create → check → delete; only the public key ever comes back', async () => {
    const { sys, ee, call } = await start()
    const created = await call('POST', '/v1/deploy-keys', { repo: 'kindred/app', author: 'human:u1' })
    expect(created.status).toBe(200)
    expect(created.data).toEqual({ keyId: expect.stringMatching(/^dk_/), publicKey: 'ssh-ed25519 AAAAPUB ee-deploy' })
    const { keyId } = created.data as { keyId: string }
    expect(JSON.stringify(created.data)).not.toContain('PRIVATE')
    expect(sys.files.get(PATHS.secrets)).not.toContain('PRIVATE-KEY-MATERIAL')

    const checked = await call('POST', `/v1/deploy-keys/${keyId}/check`, { repo: 'kindred/app' })
    expect(checked.data).toEqual({ ok: true, branches: ['main'] })

    const deleted = await call('DELETE', `/v1/deploy-keys/${keyId}`, { author: 'human:u1' })
    expect(deleted).toEqual({ status: 200, data: { ok: true } })
    expect(ee.secrets.all()['_deploy_keys']?.[keyId]).toBeUndefined()
    expect(ee.journal.events.map((e) => e.type)).toEqual(['deploy_key.created', 'deploy_key.deleted'])

    const again = await call('DELETE', `/v1/deploy-keys/${keyId}`, { author: 'human:u1' })
    expect(again.status).toBe(404)
  })

  it('rejects a malformed repo or key id', async () => {
    const { call } = await start()
    expect((await call('POST', '/v1/deploy-keys', { repo: 'not a repo', author: 'a' })).status).toBe(400)
    expect((await call('DELETE', '/v1/deploy-keys/../../etc', { author: 'a' })).status).toBe(404)
  })

  it('the secret scope is not settable through POST /v1/secrets', async () => {
    const { call } = await start()
    const r = await call('POST', '/v1/secrets', { workload: '_deploy_keys', name: 'X', value: 'y', author: 'a' })
    expect(r.status).toBe(403)
  })
})

describe('control API: an app variable is revealed or deleted, never a system one', () => {
  const release = { kind: 'release', tarball: '/var/lib/ee/releases/x.tar.gz', sha256: 'a'.repeat(64) }
  const state = () => ({
    workloads: [
      { name: 'os', tier: 'system', source: release, env: {}, secrets: ['EE_CLAIM_TOKEN_HASH'], deploy: { auto: false } },
      { name: 'shop', tier: 'app', source: release, env: {}, secrets: ['API_KEY', 'OTHER'], deploy: { auto: false } },
    ],
    routes: [],
    settings: { consoleHost: 'os.example.com', publicHost: null, callsHost: null },
  })
  async function seeded() {
    const started = await start()
    const { ee } = started
    vi.spyOn(ee.repo, 'read').mockResolvedValue(state() as never)
    const committed: ReturnType<typeof state>[] = []
    vi.spyOn(ee.repo, 'commit').mockImplementation(async (_m, _a, mutate) => {
      committed.push(mutate(state() as never) as never)
      return 'r'.repeat(40)
    })
    vi.spyOn(ee, 'reconcile').mockResolvedValue(undefined as never)
    await ee.secrets.set('shop', 'API_KEY', 'sk-shop-1')
    await ee.secrets.set('shop', 'OTHER', 'o')
    await ee.secrets.set('os', 'EE_CLAIM_TOKEN_HASH', 'h')
    return { ...started, committed }
  }

  it('POST /v1/secrets/reveal answers the value of an app variable, journaled without it', async () => {
    const { ee, call } = await seeded()
    const r = await call('POST', '/v1/secrets/reveal', { workload: 'shop', name: 'API_KEY', author: 'human:u1' })
    expect(r.status).toBe(200)
    expect(r.data).toEqual({ value: 'sk-shop-1' })
    const e = ee.journal.events.find((x) => x.type === 'secret.revealed')
    expect(e).toMatchObject({ workload: 'shop', message: 'secret API_KEY revealed to human:u1' })
    expect(JSON.stringify(ee.journal.events)).not.toContain('sk-shop-1')
  })

  it('reveal refuses a system workload, an internal scope, and an unset name', async () => {
    const { call } = await seeded()
    expect((await call('POST', '/v1/secrets/reveal', { workload: 'os', name: 'EE_CLAIM_TOKEN_HASH', author: 'a' })).status).toBe(403)
    expect((await call('POST', '/v1/secrets/reveal', { workload: '_postgres', name: 'X', author: 'a' })).status).toBe(403)
    expect((await call('POST', '/v1/secrets/reveal', { workload: 'shop', name: 'NOPE', author: 'a' })).status).toBe(404)
    expect((await call('POST', '/v1/secrets/reveal', { workload: 'ghost', name: 'API_KEY', author: 'a' })).status).toBe(404)
  })

  it('DELETE /v1/secrets forgets the value and the declaration, journaled', async () => {
    const { ee, call, committed } = await seeded()
    const r = await call('DELETE', '/v1/secrets', { workload: 'shop', name: 'API_KEY', author: 'human:u1' })
    expect(r.status).toBe(200)
    expect(r.data).toEqual({ ok: true, reconcileError: null })
    expect(ee.secrets.all()['shop']).toEqual({ OTHER: 'o' })
    expect(committed.at(-1)!.workloads.find((w) => w.name === 'shop')!.secrets).toEqual(['OTHER'])
    expect(ee.journal.events.find((x) => x.type === 'secret.deleted')).toMatchObject({
      workload: 'shop',
      message: 'secret API_KEY deleted by human:u1',
    })
  })

  it('delete refuses a system workload and answers 404 for a name that is not there', async () => {
    const { ee, call } = await seeded()
    expect((await call('DELETE', '/v1/secrets', { workload: 'os', name: 'EE_CLAIM_TOKEN_HASH', author: 'a' })).status).toBe(403)
    expect(ee.secrets.all()['os']?.['EE_CLAIM_TOKEN_HASH']).toBe('h')
    expect((await call('DELETE', '/v1/secrets', { workload: 'shop', name: 'NOPE', author: 'a' })).status).toBe(404)
  })
})

describe('control API: apps from the dashboard', () => {
  it('GET /v1/catalog lists the runtimes eigen provides', async () => {
    const { call } = await start()
    const r = await call('GET', '/v1/catalog')
    expect(r.status).toBe(200)
    expect((r.data as { runtimes: { node: string } }).runtimes.node).toContain('22')
  })

  it('POST /v1/apps refuses a contract the catalog lacks, as a catalog_gap naming it', async () => {
    const { call } = await start()
    const r = await call('POST', '/v1/apps', {
      name: 'shop',
      source: { kind: 'git', mirror: 'sources/gh-shop.git', ref: 'main', rev: 'c'.repeat(40) },
      env: {},
      secrets: [],
      deploy: { auto: false },
      contract: { runtime: 'node', node: '18', start: ['node', 'index.js'] },
      author: 'human:u1',
    })
    expect(r.status).toBe(422)
    expect(r.data).toMatchObject({ type: 'urn:ee:catalog_gap', missing: ['runtime node@18'] })
  })

  it('GET /v1/sources/contract reads ee.json at a rev from the mirror, or says there is none', async () => {
    const { sys, call } = await start()
    const rev = 'c'.repeat(40)
    sys.files.set(`${PATHS.company}/sources/gh-shop.git`, '')
    sys.gitTree = { 'ee.json': JSON.stringify({ runtime: 'node', node: '22', start: ['node', 'index.js'] }) }
    const found = await call('GET', `/v1/sources/contract?name=gh-shop&rev=${rev}`)
    expect(found.status).toBe(200)
    expect(found.data).toMatchObject({ present: true, contract: { runtime: 'node', start: ['node', 'index.js'] }, gap: null })

    sys.gitTree = { 'ee.json': JSON.stringify({ runtime: 'node', node: '16', start: ['node', 'index.js'] }) }
    const gap = await call('GET', `/v1/sources/contract?name=gh-shop&rev=${rev}`)
    expect(gap.data).toMatchObject({ present: true, gap: ['runtime node@16'] })

    sys.gitTree = {}
    const none = await call('GET', `/v1/sources/contract?name=gh-shop&rev=${rev}`)
    expect(none.data).toEqual({ present: false, contract: null, gap: null, error: null })

    expect((await call('GET', `/v1/sources/contract?name=../x&rev=${rev}`)).status).toBe(400)
    expect((await call('GET', `/v1/sources/contract?name=gh-nope&rev=${rev}`)).status).toBe(404)
  })

  it('GET /v1/events?workload= returns that workload’s deploy history, newest last', async () => {
    const { ee, call } = await start()
    ee.journal.events.push(
      { id: '1', time: 't1', type: 'deploy.started', workload: 'shop', message: 'm1', data: {} },
      { id: '2', time: 't2', type: 'deploy.started', workload: 'other', message: 'm2', data: {} },
      { id: '3', time: 't3', type: 'deploy.succeeded', workload: 'shop', message: 'm3', data: { release: 'r' } },
    )
    const r = await call('GET', '/v1/events?workload=shop')
    expect(r.status).toBe(200)
    expect(r.data.events.map((e: { id: string }) => e.id)).toEqual(['1', '3'])
  })

  it('GET /v1/sources/tree lists the repo at a rev, bounded by depth', async () => {
    const { sys, call } = await start()
    const rev = 'c'.repeat(40)
    sys.files.set(`${PATHS.company}/sources/gh-shop.git`, '')
    sys.gitTree = { 'README.md': '# shop', 'package.json': '{}', 'server/main.js': 'x', 'server/lib/deep.js': 'y' }
    const r = await call('GET', `/v1/sources/tree?name=gh-shop&rev=${rev}&depth=2`)
    expect(r.status).toBe(200)
    const paths = r.data.entries.map((e: { path: string }) => e.path)
    expect(paths).toEqual(expect.arrayContaining(['README.md', 'package.json', 'server', 'server/main.js', 'server/lib']))
    expect(paths).not.toContain('server/lib/deep.js')
    expect(r.data.entries.find((e: { path: string }) => e.path === 'package.json')).toEqual({ path: 'package.json', type: 'blob', size: 2 })
    expect(r.data.truncated).toBe(false)
    expect((await call('GET', `/v1/sources/tree?name=gh-nope&rev=${rev}&depth=1`)).status).toBe(404)
    expect((await call('GET', `/v1/sources/tree?name=gh-shop&rev=${rev}&depth=99`)).status).toBe(400)
  })

  it('GET /v1/sources/file returns one text file, refusing traversal, symlinks, binaries and big files', async () => {
    const { sys, call } = await start()
    const rev = 'c'.repeat(40)
    sys.files.set(`${PATHS.company}/sources/gh-shop.git`, '')
    sys.gitTree = { 'README.md': '# shop\nrun node server/main.js', 'big.txt': 'a'.repeat(64 * 1024 + 1), 'logo.png': 'PNG\u0000\u0001', link: 'x' }
    sys.symlinks.add('link')
    const ok = await call('GET', `/v1/sources/file?name=gh-shop&rev=${rev}&path=README.md`)
    expect(ok).toEqual({ status: 200, data: { path: 'README.md', size: 30, content: '# shop\nrun node server/main.js' } })
    for (const bad of ['../etc/passwd', '/etc/passwd', 'a/../../b', 'a//b', '.git/config', 'a\\b']) {
      expect((await call('GET', `/v1/sources/file?name=gh-shop&rev=${rev}&path=${encodeURIComponent(bad)}`)).status).toBe(400)
    }
    expect((await call('GET', `/v1/sources/file?name=gh-shop&rev=${rev}&path=big.txt`)).status).toBe(413)
    expect((await call('GET', `/v1/sources/file?name=gh-shop&rev=${rev}&path=logo.png`)).status).toBe(415)
    expect((await call('GET', `/v1/sources/file?name=gh-shop&rev=${rev}&path=link`)).status).toBe(415)
    expect((await call('GET', `/v1/sources/file?name=gh-shop&rev=${rev}&path=missing.md`)).status).toBe(404)
  })

  it('GET /v1/sources/file takes a larger max (up to 512 KB) for a caller that edits the file; the 64 KB default stays', async () => {
    const { sys, call } = await start()
    const rev = 'c'.repeat(40)
    sys.files.set(`${PATHS.company}/sources/gh-shop.git`, '')
    sys.gitTree = { 'big.js': 'a'.repeat(100 * 1024), 'huge.js': 'a'.repeat(512 * 1024 + 1) }
    expect((await call('GET', `/v1/sources/file?name=gh-shop&rev=${rev}&path=big.js`)).status).toBe(413)
    const ok = await call('GET', `/v1/sources/file?name=gh-shop&rev=${rev}&path=big.js&max=524288`)
    expect(ok.status).toBe(200)
    expect((ok.data as { size: number }).size).toBe(100 * 1024)
    expect((await call('GET', `/v1/sources/file?name=gh-shop&rev=${rev}&path=huge.js&max=524288`)).status).toBe(413)
    expect((await call('GET', `/v1/sources/file?name=gh-shop&rev=${rev}&path=big.js&max=524289`)).status).toBe(400)
  })

  it('GET /v1/sources/grep takes 1..10 one-line texts and answers the files with their matches', async () => {
    const { sys, call } = await start()
    const rev = 'c'.repeat(40)
    sys.files.set(`${PATHS.company}/sources/gh-shop.git`, '')
    sys.grep = { 'Fast search': ['src/a.js', 'src/b.js'], 'Find anything': ['src/b.js'] }
    const r = await call('GET', `/v1/sources/grep?name=gh-shop&rev=${rev}&text=${encodeURIComponent('Fast search')}&text=${encodeURIComponent('Find anything')}`)
    expect(r).toEqual({
      status: 200,
      data: { files: [{ path: 'src/b.js', matches: ['Fast search', 'Find anything'] }, { path: 'src/a.js', matches: ['Fast search'] }] },
    })
    const eleven = Array.from({ length: 11 }, (_, n) => `text=t${n}`).join('&')
    expect((await call('GET', `/v1/sources/grep?name=gh-shop&rev=${rev}&${eleven}`)).status).toBe(400)
    expect((await call('GET', `/v1/sources/grep?name=gh-shop&rev=${rev}`)).status).toBe(400)
    expect((await call('GET', `/v1/sources/grep?name=gh-shop&rev=${rev}&text=${encodeURIComponent('a\nb')}`)).status).toBe(400)
    expect((await call('GET', `/v1/sources/grep?name=gh-nope&rev=${rev}&text=x`)).status).toBe(404)
  })

  it('POST /v1/sources/commit validates the change and who it is by; a missing mirror is 404', async () => {
    const { call } = await start()
    const commit = {
      name: 'gh-shop',
      url: 'https://github.com/kindred/shop.git',
      ref: 'main',
      base: 'c'.repeat(40),
      files: [{ path: 'a.txt', content: 'a' }],
      message: 'm',
      author: { name: 'eigenEnterprise', email: 'ee@os.example.com' },
      coAuthor: { name: 'Ada', email: 'ada@example.com' },
    }
    expect((await call('POST', '/v1/sources/commit', { ...commit, author: { name: 'x <evil>', email: 'ee@os.example.com' } })).status).toBe(400)
    expect((await call('POST', '/v1/sources/commit', { ...commit, coAuthor: { name: 'Ada', email: 'ada@example.com\nX: y' } })).status).toBe(400)
    expect((await call('POST', '/v1/sources/commit', { ...commit, files: [] })).status).toBe(400)
    expect((await call('POST', '/v1/sources/commit', { ...commit, files: Array.from({ length: 11 }, (_, n) => ({ path: `f${n}`, content: 'x' })) })).status).toBe(400)
    expect((await call('POST', '/v1/sources/commit', { ...commit, base: 'main' })).status).toBe(400)
    expect((await call('POST', '/v1/sources/commit', commit)).status).toBe(404)
  })

  it('a refused source write answers ee’s problem type (the caller tells the classes apart structurally)', async () => {
    const { sys, call } = await start()
    sys.files.set(`${PATHS.company}/sources/gh-shop.git`, '')
    // The mirror's branch is at a*40 (the fake's rev-parse): another base is stale.
    const r = await call('POST', '/v1/sources/commit', {
      name: 'gh-shop',
      url: 'https://github.com/kindred/shop.git',
      ref: 'main',
      base: 'b'.repeat(40),
      files: [{ path: 'a.txt', content: 'a' }],
      message: 'm',
      author: { name: 'eigenEnterprise', email: 'ee@os.example.com' },
    })
    expect(r.status).toBe(409)
    expect((r.data as { type: string }).type).toBe('urn:ee:source_stale')
  })
})

describe('control API: deploys (progress + log per attempt)', () => {
  it('GET /v1/deploys?workload= lists that workload’s attempts newest first, with status and stages', async () => {
    const { sys, ee, call } = await start()
    const one = new DeployRun(sys, ee.journal, 'shop', () => [])
    one.stage('fetching')
    await one.succeed('rel1')
    const two = new DeployRun(sys, ee.journal, 'shop', () => [])
    two.stage('building')
    new DeployRun(sys, ee.journal, 'other', () => [])
    const r = await call('GET', '/v1/deploys?workload=shop')
    expect(r.status).toBe(200)
    expect(r.data.deploys.map((d: { id: string }) => d.id)).toEqual([two.record.id, one.record.id])
    expect(r.data.deploys[0]).toMatchObject({ status: 'running', stage: 'building' })
    expect(r.data.deploys[1]).toMatchObject({ status: 'live', release: 'rel1' })
    expect((await call('GET', '/v1/deploys?workload=../x')).status).toBe(400)
  })

  it('GET /v1/deploys/:id/log returns the bounded, redacted log, live while running and after it ends', async () => {
    const { sys, ee, call } = await start()
    const run = new DeployRun(sys, ee.journal, 'shop', () => ['hunter2-secret'])
    run.stage('health')
    run.log('start', "Error: Cannot find module 'index.js'\ncode: 'MODULE_NOT_FOUND'\npw=hunter2-secret")
    const live = await call('GET', `/v1/deploys/${run.record.id}/log`)
    expect(live.status).toBe(200)
    expect(live.data.deploy).toMatchObject({ id: run.record.id, status: 'running', stage: 'health' })
    expect(live.data.lines.join('\n')).toContain('MODULE_NOT_FOUND')
    await run.fail('the app crashed on start (exit status 1)')
    const ended = await call('GET', `/v1/deploys/${run.record.id}/log`)
    expect(ended.data.deploy).toMatchObject({ status: 'failed', error: 'the app crashed on start (exit status 1)' })
    expect(ended.data.lines.join('\n')).toContain('MODULE_NOT_FOUND')
    expect(JSON.stringify(ended.data)).not.toContain('hunter2-secret')
    const many = new DeployRun(sys, ee.journal, 'shop', () => [])
    many.log('build', Array.from({ length: 1000 }, (_, i) => `line ${i}`).join('\n'))
    const bounded = await call('GET', `/v1/deploys/${many.record.id}/log`)
    expect(bounded.data.lines).toHaveLength(400)
    expect(bounded.data.lines.at(-1)).toBe('line 999')
    expect((await call('GET', '/v1/deploys/00000000-0000-0000-0000-000000000000/log')).status).toBe(404)
    expect((await call('GET', '/v1/deploys/..%2Fetc/log')).status).toBe(404)
  })

  it('removing an app forgets its deploys and their logs', async () => {
    // (DELETE /v1/apps commits to the company repo, which this fake box has no git for; the
    // verb calls forgetDeploys right before forgetWorkload.)
    const { sys, ee, call } = await start()
    const run = new DeployRun(sys, ee.journal, 'shop', () => [])
    await run.fail('x')
    const other = new DeployRun(sys, ee.journal, 'other', () => [])
    await other.fail('y')
    expect(sys.files.has(`${PATHS.root}/deploys/${run.record.id}.log`)).toBe(true)
    await forgetDeploys(sys, ee.journal, 'shop')
    expect(ee.journal.deploys.map((d) => d.workload)).toEqual(['other'])
    expect(sys.files.has(`${PATHS.root}/deploys/${run.record.id}.log`)).toBe(false)
    expect((await call('GET', `/v1/deploys/${run.record.id}/log`)).status).toBe(404)
  })

  it('GET /v1/sources/files lists the repo’s files at a rev, for the agent harness to diagnose', async () => {
    const { sys, call } = await start()
    sys.files.set(`${PATHS.company}/sources/gh-shop.git`, '')
    sys.gitTree = { 'package.json': '{}', 'server.js': '' }
    const r = await call('GET', `/v1/sources/files?name=gh-shop&rev=${'c'.repeat(40)}`)
    expect(r.status).toBe(200)
    expect(r.data).toEqual({ files: ['package.json', 'server.js'], truncated: false })
  })
})

describe('control API: updates (Settings → Updates)', () => {
  const desired = (managed: boolean) =>
    ({
      settings: {
        managed: managed ? { controlPlane: 'https://cp.example.com', boxId: '00000000-0000-4000-8000-000000000000', pollSeconds: 60 } : null,
        releaseSource: { kind: 'github', repo: 'hikaru90/eigen-enterprise' },
      },
      workloads: [{ name: 'os', source: { kind: 'release', tarball: '/var/lib/ee/releases/eigenenterprise-0.5.16-14424746613a-linux-arm64.tar.gz' } }],
    }) as never

  it('GET /v1/upgrade: what runs, where releases come from, no update yet', async () => {
    const { ee, call } = await start()
    vi.spyOn(ee.repo, 'read').mockResolvedValue(desired(false))
    vi.spyOn(ee.repo, 'readWorkload').mockResolvedValue((desired(false) as { workloads: never[] }).workloads[0]!)
    const r = await call('GET', '/v1/upgrade')
    expect(r).toEqual({
      status: 200,
      data: {
        installed: { tarball: 'eigenenterprise-0.5.16-14424746613a-linux-arm64.tar.gz', version: '0.5.16' },
        managed: false,
        plan: null,
        source: { kind: 'github', repo: 'hikaru90/eigen-enterprise' },
        job: null,
        lastOutcome: null,
      },
    })
  })

  it('POST /v1/upgrade on a managed box: 409, nothing started', async () => {
    const { sys, ee, call } = await start()
    vi.spyOn(ee.repo, 'read').mockResolvedValue(desired(true))
    vi.spyOn(ee.repo, 'readWorkload').mockResolvedValue((desired(true) as { workloads: never[] }).workloads[0]!)
    const runs = vi.spyOn(sys, 'run')
    const r = await call('POST', '/v1/upgrade', { release: 'eigenenterprise-0.5.17-aaaaaaaaaaaa', author: 'human:u1' })
    expect(r.status).toBe(409)
    expect(JSON.stringify(r.data)).toMatch(/hosting provider/)
    expect(runs.mock.calls.some(([cmd]) => cmd === 'systemd-run')).toBe(false)
  })
})

describe('control API: Drive app previews (plan/phase-drive-app-preview.md)', () => {
  const ID = 'pv3f9a0c12be47'
  type Reply = { status: number; data: Record<string, any> } // eslint-disable-line @typescript-eslint/no-explicit-any
  async function previewBox() {
    const sys = new PreviewBox()
    sys.files.set(PATHS.masterKey, randomBytes(32).toString('base64'))
    const ee = new Ee(sys, await SecretStore.open(sys), {}, {}, {}, { scan: async () => ({ files: 3, bytes: 10 }) })
    ee.journal = emptyJournal()
    vi.spyOn(ee.repo, 'read').mockResolvedValue({ settings: { consoleHost: 'os.ee.localhost' } } as never)
    // What a reconcile hands the edge: desired state's routes (ee adds the previews).
    vi.spyOn(ee, 'reconcile').mockImplementation(async () => {
      await ee['loadEdge']({ routes: [{ host: 'os.ee.localhost', workload: 'os' }], upstreams: { os: { kind: 'proxy', port: 4100 } }, acmeEmail: null, trustedProxy: null })
      return undefined as never
    })
    dir = await mkdtemp(join(tmpdir(), 'ee-ctl-'))
    const socketPath = join(dir, 'ee.sock')
    server = createServer(controlHandler(ee))
    await new Promise<void>((r) => server!.listen(socketPath, r))
    const call = (method: string, path: string, body?: unknown) =>
      new Promise<Reply>((resolve, reject) => {
        const text = body === undefined ? '' : JSON.stringify(body)
        const req = request({ socketPath, path, method, headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) } }, (res) => {
          let raw = ''
          res.on('data', (d) => (raw += String(d)))
          res.on('end', () => resolve({ status: res.statusCode ?? 0, data: raw ? JSON.parse(raw) : null }))
        })
        req.on('error', reject)
        req.end(text)
      })
    const handOff = (id = ID) => {
      const content = `TAR-${id}-${sys.clock}`
      sys.archives.set(content, { 'package.json': JSON.stringify({ scripts: { dev: 'vite' } }), 'package-lock.json': '{}' })
      const tarball = `${PATHS.osState}/previews/${id}-${sys.clock}.tar.gz`
      sys.files.set(tarball, content)
      return { id, tarball, sha256: createHash('sha256').update(content).digest('hex'), folderName: 'vite-app', author: 'user:alex' }
    }
    const lastEdgeHosts = () => {
      const cfg = sys.caddyLoads.at(-1) as { apps: { http: { servers: { ee: { routes: Array<{ match: Array<{ host: string[] }>; handle: unknown[] }> } } } } }
      return cfg.apps.http.servers.ee.routes.map((r) => ({ host: r.match[0]!.host[0], handler: (r.handle[0] as { handler: string }).handler }))
    }
    return { sys, ee, call, handOff, lastEdgeHosts }
  }

  it('start → status → seen → stop over the socket, with the edge following', async () => {
    const { ee, call, handOff, lastEdgeHosts } = await previewBox()
    const started = await call('POST', '/v1/previews', handOff())
    expect(started.status).toBe(202)
    expect(started.data.preview).toMatchObject({ id: ID, state: 'installing', host: `${ID}.preview.os.ee.localhost`, url: `https://${ID}.preview.os.ee.localhost/` })
    await ee.previews.settled()

    const one = await call('GET', `/v1/previews/${ID}`)
    expect(one.status).toBe(200)
    expect(one.data.preview).toMatchObject({ state: 'running', script: 'dev', error: null })
    expect(lastEdgeHosts()).toEqual([
      { host: 'os.ee.localhost', handler: 'subroute' },
      { host: `${ID}.preview.os.ee.localhost`, handler: 'reverse_proxy' },
    ])

    const list = await call('GET', '/v1/previews')
    expect(list.data.previews.map((p: { id: string }) => p.id)).toEqual([ID])

    const busy = await call('POST', '/v1/previews', handOff('pv000000000001'))
    expect(busy.status).toBe(409)
    expect(busy.data).toMatchObject({ type: 'urn:ee:preview_busy', running: { id: ID, folderName: 'vite-app', state: 'running' } })

    expect((await call('POST', `/v1/previews/${ID}/seen`, {})).status).toBe(200)

    const stopped = await call('DELETE', `/v1/previews/${ID}`, { author: 'user:alex' })
    expect(stopped.status).toBe(200)
    expect(stopped.data.preview.state).toBe('stopped')
    expect(lastEdgeHosts()).toEqual([{ host: 'os.ee.localhost', handler: 'subroute' }])
    expect(ee.journal.events.map((e) => e.type).filter((t) => t.startsWith('preview.'))).toEqual(['preview.started', 'preview.running', 'preview.stopped'])
  })

  it('answers problem types the kernel can tell apart', async () => {
    const { call, handOff } = await previewBox()
    const missing = await call('GET', `/v1/previews/${ID}`)
    expect(missing.status).toBe(404)
    expect(missing.data.type).toBe('urn:ee:preview_not_found')
    expect((await call('GET', '/v1/previews/not-an-id')).status).toBe(404)
    const bad = await call('POST', '/v1/previews', { ...handOff(), id: 'nope' })
    expect(bad.status).toBe(400)
    expect(bad.data.type).toBe('urn:ee:invalid_input')
    const outside = await call('POST', '/v1/previews', { ...handOff(), tarball: '/etc/shadow' })
    expect(outside.status).toBe(422)
    expect(outside.data.type).toBe('urn:ee:preview_rejected')
    expect((await call('DELETE', `/v1/previews/${ID}`, { author: 'user:alex' })).status).toBe(404)
  })
})

describe('control API: domain claims on a managed box (plan/domains-one-claim.md D4)', () => {
  const release = { kind: 'release', tarball: '/var/lib/ee/releases/x.tar.gz', sha256: 'a'.repeat(64) }
  const state = (managed: boolean) => ({
    rev: 'x',
    workloads: [{ name: 'os', tier: 'system', source: release, env: {}, secrets: [], deploy: { auto: false } }],
    routes: [{ host: 'os.example.com', workload: 'os' }],
    settings: {
      consoleHost: 'os.example.com',
      publicHost: null,
      callsHost: null,
      managed: managed ? { controlPlane: 'https://hosting.example.com', boxId: '0b9a7c3e-1f2d-4c5b-8a6e-9d8c7b6a5f4e', pollSeconds: 60 } : null,
    },
  })
  const claims = [{ host: 'www.example.com', verified: false, txtName: '_ee-verify.www.example.com', txtValue: 'company-token' }]

  it('GET /v1/status: claims is null until the control plane sent some, then the stored list; cleared again on null', async () => {
    const { sys, ee, call } = await start()
    vi.spyOn(ee.repo, 'read').mockResolvedValue(state(true) as never)
    expect(((await call('GET', '/v1/status')).data as { claims: unknown }).claims).toBeNull()
    await fleetHost(ee).saveClaims(claims)
    expect(JSON.parse(sys.files.get(PATHS.fleetClaims)!)).toEqual({ version: 1, claims })
    const r = await call('GET', '/v1/status')
    expect(r.status).toBe(200)
    expect((r.data as { claims: unknown }).claims).toEqual(claims)
    await fleetHost(ee).saveClaims(null)
    expect(sys.files.has(PATHS.fleetClaims)).toBe(false)
    expect(((await call('GET', '/v1/status')).data as { claims: unknown }).claims).toBeNull()
  })

  it('GET /v1/status: hostedAddress is null until the control plane sent one, then { mailDomain, siteHost } (plan/hosted-address.md H5)', async () => {
    const { sys, ee, call } = await start()
    vi.spyOn(ee.repo, 'read').mockResolvedValue(state(true) as never)
    expect(((await call('GET', '/v1/status')).data as { hostedAddress: unknown }).hostedAddress).toBeNull()
    const hostedAddress = { mailDomain: 'acme.eigenenterprise.app', siteHost: 'www.acme.eigenenterprise.app' }
    await fleetHost(ee).saveHostedAddress({ hostedAddress, fleetSiteHost: hostedAddress.siteHost })
    expect(JSON.parse(sys.files.get(PATHS.fleetHostedAddress)!)).toEqual({ version: 1, hostedAddress, fleetSiteHost: hostedAddress.siteHost })
    expect(await fleetHost(ee).readHostedAddress()).toEqual({ hostedAddress, fleetSiteHost: hostedAddress.siteHost })
    expect(((await call('GET', '/v1/status')).data as { hostedAddress: unknown }).hostedAddress).toEqual(hostedAddress)
    await fleetHost(ee).saveHostedAddress({ hostedAddress: null, fleetSiteHost: null })
    expect(sys.files.has(PATHS.fleetHostedAddress)).toBe(false)
    expect(((await call('GET', '/v1/status')).data as { hostedAddress: unknown }).hostedAddress).toBeNull()
  })

  it('GET /v1/status: fleetReport is null off a managed box; managed, the last report that left it (file across restarts)', async () => {
    const { ee, call } = await start()
    vi.spyOn(ee.repo, 'read').mockResolvedValue(state(false) as never)
    expect(((await call('GET', '/v1/status')).data as { fleetReport: unknown }).fleetReport).toBeNull()
    vi.spyOn(ee.repo, 'read').mockResolvedValue(state(true) as never)
    expect(((await call('GET', '/v1/status')).data as { fleetReport: unknown }).fleetReport).toEqual({ controlPlane: 'https://hosting.example.com', sent: null })
    const report = { protocol: 1, eeVersion: '1.0.0', features: ['activity'], release: null, health: { os: 'healthy', reconcileError: null }, seats: 2, hosts: [], disk: null, backup: null, ignoredFields: [] }
    await fleetHost(ee).saveSentReport({ at: '2026-12-28T10:00:00.000Z', report: report as never })
    expect(((await call('GET', '/v1/status')).data as { fleetReport: unknown }).fleetReport).toEqual({
      controlPlane: 'https://hosting.example.com',
      sent: { at: '2026-12-28T10:00:00.000Z', report },
    })
  })

  it('GET /v1/status: a box that is not managed reports hostedAddress: null', async () => {
    const { sys, ee, call } = await start()
    sys.files.set(PATHS.fleetHostedAddress, JSON.stringify({ version: 1, hostedAddress: { mailDomain: 'a.b', siteHost: 'www.a.b' }, fleetSiteHost: null }))
    vi.spyOn(ee.repo, 'read').mockResolvedValue(state(false) as never)
    expect(((await call('GET', '/v1/status')).data as { hostedAddress: unknown }).hostedAddress).toBeNull()
  })

  it('GET /v1/upgrade: the planned update the control plane sent, null again once it withdrew it', async () => {
    const { sys, ee, call } = await start()
    vi.spyOn(ee.repo, 'read').mockResolvedValue(state(true) as never)
    vi.spyOn(ee.repo, 'readWorkload').mockResolvedValue({ name: 'os', source: { kind: 'release', tarball: '/var/lib/ee/releases/eigenenterprise-0.6.18-14424746613a-linux-arm64.tar.gz' } } as never)
    const plan = { release: 'eigenenterprise-0.6.19-aaaaaaaaaaaa', version: '0.6.19', installsAt: '2026-12-23T15:00:00.000Z' }
    await fleetHost(ee).saveReleasePlan(plan)
    expect(JSON.parse(sys.files.get(PATHS.fleetReleasePlan)!)).toEqual({ version: 1, plan })
    expect((await call('GET', '/v1/upgrade')).data).toMatchObject({ managed: true, plan })
    await fleetHost(ee).saveReleasePlan(null)
    expect(sys.files.has(PATHS.fleetReleasePlan)).toBe(false)
    expect((await call('GET', '/v1/upgrade')).data).toMatchObject({ managed: true, plan: null })
  })

  it("the fleet's last update is the newest end in the journal, with its time and without its reason", async () => {
    const { ee } = await start()
    expect(fleetHost(ee).lastUpgrade()).toBeNull()
    const outcome = { release: 'eigenenterprise-0.6.19-aaaaaaaaaaaa', from: null, step: 'watching', ok: false, reason: 'https://user:pw@db.internal said no', rolledBack: true }
    const event = (time: string, o: object) => ({ id: time, time, type: 'upgrade.failed', workload: 'os', message: 'm', data: { outcome: o } })
    ee.journal.events.push(event('2026-12-22T10:00:00.000Z', { ...outcome, rolledBack: false }), event('2026-12-23T10:00:00.000Z', outcome))
    expect(fleetHost(ee).lastUpgrade()).toEqual({ release: outcome.release, step: 'watching', ok: false, rolledBack: true, at: '2026-12-23T10:00:00.000Z' })
  })

  it('GET /v1/status: a box that is not managed reports claims: null', async () => {
    const { sys, ee, call } = await start()
    sys.files.set(PATHS.fleetClaims, JSON.stringify({ version: 1, claims }))
    vi.spyOn(ee.repo, 'read').mockResolvedValue(state(false) as never)
    expect(((await call('GET', '/v1/status')).data as { claims: unknown }).claims).toBeNull()
  })
})

describe('the watchdog in the daemon (watchdog.ts)', () => {
  /** A box where nothing else runs (every `systemctl is-active` says inactive), with os live on slot b. */
  async function box(contract: Record<string, unknown>) {
    const sys = new FakeSystem()
    const runs: string[][] = []
    const run = sys.run.bind(sys)
    sys.run = async (cmd: string, args: string[]) => {
      runs.push([cmd, ...args])
      if (cmd === 'systemctl' && args[0] === 'is-active') return { code: 3, stdout: 'inactive\n', stderr: '' }
      return run(cmd, args)
    }
    sys.files.set(PATHS.masterKey, randomBytes(32).toString('base64'))
    let t = Date.parse('2026-12-03T20:00:00Z')
    const probes: string[] = []
    const ee = new Ee(sys, await SecretStore.open(sys), {}, {}, {}, {}, {}, {
      now: () => t,
      probe: async (port, path) => {
        probes.push(`${port}${path}`)
        return { ok: false, reason: 'no answer within 5s' }
      },
      log: () => {},
    })
    ee.journal = emptyJournal()
    ee.journal.workloads['os'] = {
      basePort: 4100,
      active: 'b',
      slots: { b: { release: 'r1', fingerprint: 'f', port: 4101 } },
      staticRoot: null,
      lastError: null,
      failedFingerprint: null,
    }
    sys.files.set(`${PATHS.workloads}/os/releases/r1/ee.json`, JSON.stringify({ runtime: 'node', node: '22', start: ['node', 'build/index.js'], ...contract }))
    const advance = (ms: number) => void (t += ms)
    return { sys, ee, runs, advance, probes }
  }

  it('restarts the live os slot after 3 failed probes of its declared path and journals it', async () => {
    const { ee, runs, advance, sys, probes } = await box({ watchdog: { path: '/healthz' } })
    for (let i = 0; i < 3; i++) {
      await ee.watchdog.step()
      advance(30_000)
    }
    expect(probes).toEqual(['4101/healthz', '4101/healthz', '4101/healthz'])
    expect(runs.filter((r) => r[1] === 'restart')).toEqual([['systemctl', 'restart', 'ee-os-b.service']])
    expect(ee.journal.events.find((x) => x.type === 'workload.watchdog_restarted')?.workload).toBe('os')
    expect(JSON.parse(sys.files.get(PATHS.journal)!).events.some((x: { type: string }) => x.type === 'workload.watchdog_restarted')).toBe(true)
  })

  it('leaves a workload alone that declares no watchdog', async () => {
    const { ee, probes, advance } = await box({})
    for (let i = 0; i < 3; i++) {
      await ee.watchdog.step()
      advance(30_000)
    }
    expect(probes).toEqual([])
  })

  it('is busy while ee applies a change, and idle after', async () => {
    const { ee } = await box({ watchdog: { path: '/healthz' } })
    let release!: () => void
    const work = ee.exclusive(() => new Promise<void>((r) => (release = r)))
    expect(await ee.watchdogBusy()).toContain('applying a change')
    await Promise.resolve()
    release()
    await work
    expect(await ee.watchdogBusy()).toBeNull()
  })

  it('is busy while an update, a restore or an install in another process runs', async () => {
    const { ee, sys } = await box({ watchdog: { path: '/healthz' } })
    const run = sys.run
    for (const unit of ['ee-upgrade.service', 'ee-fleet-upgrade.service', 'ee-restore.service']) {
      sys.run = async (cmd: string, args: string[]) =>
        cmd === 'systemctl' && args[0] === 'is-active' && args.includes(unit) ? { code: 0, stdout: '', stderr: '' } : run(cmd, args)
      expect(await ee.watchdogBusy()).not.toBeNull()
    }
    sys.run = run
    sys.files.set(`${PATHS.root}/watchdog-hold-install.json`, JSON.stringify({ pid: 123, since: '2026-12-03T20:00:00Z' }))
    sys.files.set('/proc/123', '')
    expect(await ee.watchdogBusy()).toContain('install')
  })

  it('does not reconcile while an install in another process holds the box (the 12-03 slot race)', async () => {
    const { ee, sys, runs } = await box({ watchdog: { path: '/healthz' } })
    sys.files.set(`${PATHS.root}/watchdog-hold-install.json`, JSON.stringify({ pid: 123, since: '2026-12-03T20:00:00Z' }))
    sys.files.set('/proc/123', '')
    const before = runs.length
    await expect(ee.reconcile()).rejects.toThrow(/held off.*install is running \(pid 123/)
    expect(runs.slice(before).filter((r) => r[0] === 'systemctl' && ['restart', 'start', 'stop'].includes(r[1]!))).toEqual([])
    expect(ee.lastReconcileError).toBeNull()
  })

  it('reconciles inside its own hold (the installer process itself)', async () => {
    const { ee, sys } = await box({ watchdog: { path: '/healthz' } })
    sys.files.set(`${PATHS.root}/watchdog-hold-install.json`, JSON.stringify({ pid: process.pid, since: '2026-12-03T20:00:00Z' }))
    sys.files.set(`/proc/${process.pid}`, '')
    await expect(ee.reconcile()).rejects.not.toThrow(/held off/)
  })

  it('reconciles inside the hold of the update that started it: ee upgrade → sh install.sh → ee bootstrap (12-08: every update since 0.5.61 refused itself)', async () => {
    const { ee, sys } = await box({ watchdog: { path: '/healthz' } })
    const [upgrade, sh] = [99_000_001, 99_000_002]
    const hold = (pid: number) => sys.files.set(`${PATHS.root}/watchdog-hold-upgrade.json`, JSON.stringify({ pid, since: '2026-12-08T10:17:16Z' }))
    sys.files.set(`/proc/${process.pid}/status`, `Name:\tnode\nPPid:\t${sh}\n`)
    sys.files.set(`/proc/${sh}/status`, `Name:\tsh\nPPid:\t${upgrade}\n`)
    sys.files.set(`/proc/${upgrade}/status`, 'Name:\tnode\nPPid:\t1\n')
    sys.files.set(`/proc/${upgrade}`, '')
    hold(upgrade)
    await expect(ee.reconcile()).rejects.not.toThrow(/held off/)
    sys.files.set('/proc/123', '')
    hold(123)
    await expect(ee.reconcile()).rejects.toThrow(/held off.*upgrade is running \(pid 123/)
  })
})

describe('control API: a website app’s database for the company export (GET /v1/apps/database)', () => {
  const raw = (socketPath: string, path: string) =>
    new Promise<{ status: number; body: string; complete: boolean }>((resolve, reject) => {
      const req = request({ socketPath, path, method: 'GET' }, (res) => {
        let body = ''
        res.on('data', (d) => (body += String(d)))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body, complete: res.complete }))
        res.on('aborted', () => resolve({ status: res.statusCode ?? 0, body, complete: false }))
        res.on('error', () => resolve({ status: res.statusCode ?? 0, body, complete: false }))
      })
      req.on('error', reject)
      req.end()
    })
  async function box(dbExists: boolean) {
    const s = await start()
    vi.spyOn(s.ee.repo, 'read').mockResolvedValue({
      settings: { consoleHost: 'os.kindred.test' },
      workloads: [{ name: 'my-shop', tier: 'app' }, { name: 'os', tier: 'system' }],
    } as never)
    const run = s.sys.run.bind(s.sys)
    s.sys.run = async (cmd: string, args: string[]) =>
      cmd === 'runuser' && args.includes('psql') ? { code: 0, stdout: dbExists ? '1\n' : '', stderr: '' } : run(cmd, args)
    const socketPath = join(dir!, 'ee.sock')
    return { ...s, socketPath }
  }

  it('streams the app’s own database (named like its login) as plain SQL', async () => {
    const { ee, socketPath } = await box(true)
    const asked: string[] = []
    ee.dumpDatabase = (db) => {
      asked.push(db)
      return { stdout: Readable.from([Buffer.from('CREATE TABLE orders ();\n'), Buffer.from('COPY orders FROM stdin;\n')]), done: Promise.resolve() }
    }
    const r = await raw(socketPath, '/v1/apps/database?workload=my-shop')
    expect(r).toEqual({ status: 200, body: 'CREATE TABLE orders ();\nCOPY orders FROM stdin;\n', complete: true })
    expect(asked).toEqual(['my_shop'])
  })

  it('answers no_database for an app without one, and refuses non-app workloads', async () => {
    const { socketPath } = await box(false)
    const none = await raw(socketPath, '/v1/apps/database?workload=my-shop')
    expect(none.status).toBe(404)
    expect(JSON.parse(none.body).type).toBe('urn:ee:no_database')
    expect((await raw(socketPath, '/v1/apps/database?workload=os')).status).toBe(403)
    expect((await raw(socketPath, '/v1/apps/database?workload=gone')).status).toBe(404)
  })

  it('cuts the response when pg_dump fails half-way (never a short file that looks whole)', async () => {
    const { ee, socketPath } = await box(true)
    ee.dumpDatabase = () => ({ stdout: Readable.from([Buffer.from('CREATE TABLE')]), done: Promise.reject(new Error('pg_dump failed (exit 1)')) })
    const r = await raw(socketPath, '/v1/apps/database?workload=my-shop')
    expect(r.status).toBe(200)
    expect(r.complete).toBe(false)
  })
})
