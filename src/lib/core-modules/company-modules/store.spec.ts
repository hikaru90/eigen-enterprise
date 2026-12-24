import type { ImportedModule, StoreDetail, StoreListing } from './store-types'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zipSync } from 'fflate'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { InMemorySharingStore } from '$lib/kernel/module-host/memory'
import type { FakeModuleWorkload } from '$lib/kernel/module-host/testing/fake-workload'
import { AGENT, MEMBER, OWNER, testHostKernel, until, type TestHostKernel } from '$lib/kernel/module-host/testing/kernel'
import type { ToolPrincipal } from '$lib/kernel/types'
import { installSigner } from '$lib/server/module-hub/publish-port'
import { redactForLog } from '$lib/server/observability/redact-for-log'
import { CORE_API_VERSION } from '../../../../contracts/core-api-version'
import { generateInstallKey } from '../../../../contracts/fixtures/install-key'
import { COMMIT_A, COMMIT_B, helloFiles, withFile } from '../../../../contracts/fixtures/module-hub-bundles'
import { TEST_ONLY_MODULE_HUB_PUBLIC_KEY_SPKI } from '../../../../contracts/fixtures/module-hub-test-key'
import { createBundle, type BundleFile } from '../../../../contracts/module-bundle'
import { parseModuleManifestYaml } from '../../../../contracts/module-manifest'
import { createMockHub, isModulePath } from '../../../../scripts/mock-hub-core'
import { moduleBundles } from './bundles'
import { companyModulesManifest } from './manifest'
import { createHubPublishPort, type HubPublishClientDeps, type ModuleHubTransport } from './publish/client'
import { ModuleRepo } from './repo'
import { CompanyModules } from './service'
import { createModuleStoreHub, STORE_LIST_TTL_MS } from './store-hub'
import { createCompanyModulesTools } from './tools'

/**
 * The module store on a server (plan/phase-module-store.md), through the modules.* tools: the real
 * signed clients against the mock hub, a real module repo, and the fake ee that runs the bundle.
 */

let k: TestHostKernel
let dir: string
let repo: ModuleRepo
let hub: ReturnType<typeof createMockHub>
let sharing: InMemorySharingStore
let clock: number
let down: boolean
/** Changes an answer on its way to this server. */
let tamper: ((path: string, answer: { status: number; body: Uint8Array }) => { status: number; body: Uint8Array }) | null
let trusted: string[]

const transport: ModuleHubTransport = async (req) => {
  if (down) throw new Error('connect ECONNREFUSED')
  const out = isModulePath(req.path) ? await hub.receiveModules(req.method, req.path, req.headers, req.body) : hub.receive(req.method, req.path, req.headers, req.body)
  const answer = { status: out.status, body: 'bytes' in out ? out.bytes : new TextEncoder().encode(JSON.stringify(out.answer)) }
  return tamper ? tamper(req.path, answer) : answer
}
const depsFor = (key: ReturnType<typeof generateInstallKey>): HubPublishClientDeps => ({
  hubUrl: () => 'https://hub.test',
  identity: async () => installSigner(key),
  transport: () => transport,
  appVersion: '0.6.0',
  coreApi: CORE_API_VERSION,
  now: () => new Date((clock += 1)),
})

const run = async <T = unknown>(name: string, input: unknown, principal: ToolPrincipal = OWNER): Promise<T> =>
  (await k.registry.execute(name, input, { principal, requestId: 'r' })) as T

/** An admin's click in Settings: the always-ask call, their yes, the call. */
async function click<T = unknown>(name: string, input: unknown): Promise<T> {
  const asked = await run(name, input).catch((e: { code: string; details?: { approvalId: string } }) => e)
  expect(asked).toMatchObject({ code: 'approval_required' })
  await run('kernel.approvals_decide', { approval_id: (asked as { details: { approvalId: string } }).details.approvalId, decision: 'approved' })
  return run<T>(name, input)
}

beforeEach(async () => {
  clock = Date.now()
  down = false
  tamper = null
  trusted = [TEST_ONLY_MODULE_HUB_PUBLIC_KEY_SPKI]
  hub = createMockHub(() => clock)
  dir = await mkdtemp(join(tmpdir(), 'store-repo-'))
  repo = new ModuleRepo(dir)
  const deps = depsFor(generateInstallKey())
  const publish = createHubPublishPort(deps)
  k = await testHostKernel({ limits: { heartbeatMs: 200, heartbeatMissMs: 5_000 }, bundles: { bytes: (id, commit) => moduleBundles(repo, k.store, publish).bytes(id, commit) } })
  sharing = new InMemorySharingStore()
  const service = new CompanyModules({
    host: k.host,
    store: k.store,
    sharing,
    repo,
    publish,
    storeHub: createModuleStoreHub(deps),
    hubKeys: async () => trusted,
    workload: k.workload,
    eventSink: k.eventSink,
    coreTools: () => k.registry.list().map((t) => t.name),
    authorOf: async (id) => ({ name: `Person ${id}`, email: `${id}@test.local` }),
    isOwner: async (id) => id === OWNER.id,
  })
  k.modules.register({ id: 'members', name: 'Members', version: '1.0.0', tools: ['members.list'], permissions: { roles: ['admin'] } })
  k.registry.register({
    name: 'members.list',
    module: 'members',
    summary: 'List members',
    inputSchema: z.object({}),
    permission: { roles: ['admin'] },
    auditClass: 'read',
    handler: async () => ({ members: [] }),
  })
  k.modules.register(companyModulesManifest)
  await k.activations.set('company-modules', true)
  for (const tool of createCompanyModulesTools(async () => service)) k.registry.register(tool)
})
afterEach(async () => {
  await k.cleanup()
  await rm(dir, { recursive: true, force: true })
})

/** hello with a version and, if asked, changed lines of its module.yaml. */
function hello(version: string, change: (yaml: string) => string = (y) => y): BundleFile[] {
  const files = helloFiles()
  const yaml = new TextDecoder().decode(files.find((f) => f.path === 'module.yaml')!.content)
  const next = change(yaml.replace(/^version: .*$/m, `version: ${version}`))
  expect(parseModuleManifestYaml(next).version).toBe(version)
  return withFile(files, 'module.yaml', next)
}
const asksMore = (yaml: string) => {
  const m = parseModuleManifestYaml(yaml)
  return JSON.stringify({ ...m, permissions: { ...m.permissions, network: ['api.example.com:443'], secrets: ['API_KEY'] } })
}
const zipB64 = (files: BundleFile[], top = '') => Buffer.from(zipSync(Object.fromEntries(files.map((f) => [`${top}${f.path}`, f.content])))).toString('base64')
const importFile = (files: BundleFile[]) => run<ImportedModule>('modules.import', { archive_b64: zipB64(files, 'hello-main/'), filename: 'hello.zip' })

/** Another company publishes a version of hello and the makers approve it. */
const other = generateInstallKey()
async function offer(files: BundleFile[], commit: string, key = other): Promise<void> {
  const deps = depsFor(key)
  const { bytes, sha256 } = createBundle(files, new Date('2026-12-24T09:00:00Z'))
  const manifest = parseModuleManifestYaml(new TextDecoder().decode(files.find((f) => f.path === 'module.yaml')!.content))
  await createHubPublishPort(deps).publish({ moduleId: manifest.id, version: manifest.version, commit, manifest: manifest as unknown as Record<string, unknown>, bundle: bytes, bundleSha256: sha256 })
  await createModuleStoreHub(deps).submit({ moduleId: manifest.id, bundleSha256: sha256, publisher: 'Other GmbH' })
  hub.decideSubmission(manifest.id, 'approved')
}
const running = (version: string) =>
  until(async () => {
    const r = await k.store.get('hello')
    return r?.state === 'running' && r.manifest?.version === version
  }, 15_000, `hello ${version} to run`)
const nothingInstalled = async () => {
  expect(await k.store.get('hello')).toBeNull()
  expect((k.workload as FakeModuleWorkload).calls.filter((c) => c.verb === 'deploy')).toEqual([])
}

describe('installing from the store', () => {
  it('shows what a module may do, installs it on an admin’s yes, runs it, and offers the update with what it newly asks for', async () => {
    await offer(hello('1.0.0'), COMMIT_A)
    const before = await run<StoreListing>('modules.store_list', {}, AGENT)
    expect(before).toMatchObject({ submissions: [], modules: [{ id: 'hello', publisher: 'Other GmbH', version: '1.0.0', mine: false, installedVersion: null, action: 'install' }] })
    const detail = await run<StoreDetail>('modules.store_get', { id: 'hello' }, AGENT)
    expect(detail.problem).toBeNull()
    expect(detail.provides.map((p) => p.name)).toContain('greet')
    expect(detail.grants).toContainEqual({ kind: 'tool', value: 'members.list', added: true })

    const installed = await click<{ state: string }>('modules.store_install', { id: 'hello', version: '1.0.0' })
    expect(installed).toMatchObject({ id: 'hello', version: '1.0.0', sentence: null })
    await running('1.0.0')
    expect(await run('x_hello.greet', { name: 'Ann' }, MEMBER)).toEqual({ greeting: 'Hello, Ann!' })
    expect(await k.store.get('hello')).toMatchObject({ origin: 'store', ownerUserId: OWNER.id, commit: COMMIT_A })
    expect((await run<StoreListing>('modules.store_list', {})).modules[0]).toMatchObject({ installedVersion: '1.0.0', action: 'installed' })
    await expect(click('modules.store_install', { id: 'hello', version: '1.0.0' })).rejects.toMatchObject({ message: expect.stringContaining('installed already') })

    await offer(hello('1.1.0', asksMore), COMMIT_B)
    const update = await run<StoreDetail>('modules.store_get', { id: 'hello' })
    expect(update.entry).toMatchObject({ version: '1.1.0', installedVersion: '1.0.0', action: 'update' })
    expect(update.grants).toEqual(
      expect.arrayContaining([
        { kind: 'tool', value: 'members.list', added: false },
        { kind: 'network', value: 'api.example.com:443', added: true },
        { kind: 'secret', value: 'API_KEY', added: true },
      ]),
    )
    // An agent can't take the update in on its own, through this tool or the deploy one.
    await expect(run('modules.store_install', { id: 'hello', version: '1.1.0' }, AGENT)).rejects.toMatchObject({ code: 'approval_required' })
    await click('modules.store_install', { id: 'hello', version: '1.1.0' })
    await running('1.1.0')
  })

  it('an agent’s call waits for an admin, who alone can say yes; a member can’t even ask', async () => {
    await offer(hello('1.0.0'), COMMIT_A)
    const input = { id: 'hello', version: '1.0.0' }
    const asked = (await run('modules.store_install', input, AGENT).catch((e: unknown) => e)) as { code: string; details: { approvalId: string } }
    expect(asked.code).toBe('approval_required')
    const decide = { approval_id: asked.details.approvalId, decision: 'approved' }
    await expect(run('kernel.approvals_decide', decide, AGENT)).rejects.toMatchObject({ code: 'human_decision_required' })
    await expect(run('modules.store_install', input, AGENT)).rejects.toMatchObject({ code: 'approval_required' })
    await nothingInstalled()
    for (const tool of ['modules.store_list', 'modules.store_get', 'modules.store_install', 'modules.import', 'modules.store_add', 'modules.store_withdraw', 'modules.secret_set']) {
      await expect(run(tool, input, MEMBER)).rejects.toMatchObject({ code: 'permission_denied' })
    }
    await run('kernel.approvals_decide', decide, OWNER)
    await run('modules.store_install', input, AGENT)
    await running('1.0.0')
  })

  it('refuses when the store moved on after the person looked', async () => {
    await offer(hello('1.0.0'), COMMIT_A)
    await run('modules.store_get', { id: 'hello' })
    await offer(hello('1.1.0'), COMMIT_B)
    await expect(click('modules.store_install', { id: 'hello', version: '1.0.0' })).rejects.toMatchObject({ code: 'invalid_input', message: expect.stringContaining('now has Hello 1.1.0') })
    await nothingInstalled()
  })

  it('refuses a tampered bundle, a manifest that is not the signed one, and a key this server does not trust', async () => {
    await offer(hello('1.0.0'), COMMIT_A)
    const install = () => click('modules.store_install', { id: 'hello', version: '1.0.0' })
    tamper = (path, a) => {
      if (!path.includes('/bundles/')) return a
      const body = Buffer.from(a.body)
      body[body.length - 1]! ^= 1
      return { ...a, body }
    }
    await expect(install()).rejects.toMatchObject({ message: expect.stringContaining('sha256') })
    tamper = (path, a) => {
      if (!path.endsWith('/store/modules/hello')) return a
      const answer = JSON.parse(new TextDecoder().decode(a.body)) as { manifest: { uses: { tools: string[] } } }
      answer.manifest.uses.tools = []
      return { ...a, body: new TextEncoder().encode(JSON.stringify(answer)) }
    }
    await expect(install()).rejects.toMatchObject({ code: 'module_unreceipted' })
    await expect(run('modules.store_get', { id: 'hello' })).rejects.toMatchObject({ code: 'module_unreceipted' })
    tamper = (path, a) => {
      if (!path.endsWith('/store/modules/hello')) return a
      const answer = JSON.parse(new TextDecoder().decode(a.body)) as { receipt: { commit: string } }
      answer.receipt.commit = COMMIT_B
      return { ...a, body: new TextEncoder().encode(JSON.stringify(answer)) }
    }
    await expect(install()).rejects.toMatchObject({ code: 'module_unreceipted', details: { detail: expect.stringContaining('signature') } })
    tamper = null
    trusted = [generateInstallKey().publicKey]
    await expect(install()).rejects.toMatchObject({ code: 'module_unreceipted', details: { detail: expect.stringContaining('not a trusted hub key') } })
    await nothingInstalled()
  })

  it('says why a module cannot run here, and does not install it', async () => {
    const needs = (y: string) => JSON.stringify({ ...parseModuleManifestYaml(y), uses: { tools: ['nowhere.tool'], events: [], slots: [] } })
    await offer(hello('1.0.0', needs), COMMIT_A)
    expect((await run<StoreDetail>('modules.store_get', { id: 'hello' })).problem).toBe('Hello needs something this server does not have: nowhere.tool.')
    await expect(click('modules.store_install', { id: 'hello', version: '1.0.0' })).rejects.toMatchObject({ message: expect.stringContaining('nowhere.tool') })
    await offer(hello('1.1.0', (y) => JSON.stringify({ ...parseModuleManifestYaml(y), requires: { 'core-api': '^99.0.0' } })), COMMIT_B)
    expect((await run<StoreDetail>('modules.store_get', { id: 'hello' })).problem).toContain('^99.0.0')
    await nothingInstalled()
  })

  it('leaves nothing behind when the server refuses to start it, and can be tried again', async () => {
    await offer(hello('1.0.0'), COMMIT_A)
    const workload = k.workload as FakeModuleWorkload
    const deploy = workload.deploy.bind(workload)
    workload.deploy = async () => Promise.reject(new Error('ee said no'))
    await expect(click('modules.store_install', { id: 'hello', version: '1.0.0' })).rejects.toThrow('ee said no')
    expect(await k.store.get('hello')).toBeNull()
    expect(k.registry.get('x_hello.greet')).toBeUndefined()
    workload.deploy = deploy
    await click('modules.store_install', { id: 'hello', version: '1.0.0' })
    await running('1.0.0')
  })

  it('an unreachable hub is an error, never an empty store; the list is kept five minutes', async () => {
    await offer(hello('1.0.0'), COMMIT_A)
    down = true
    await expect(run('modules.store_list', {})).rejects.toMatchObject({ code: 'hub_unavailable', message: "The module store can't be reached right now. Try again in a few minutes." })
    down = false
    expect((await run<StoreListing>('modules.store_list', {})).modules).toHaveLength(1)
    const asked = hub.requests.length
    await run('modules.store_list', {})
    expect(hub.requests).toHaveLength(asked)
    down = true
    clock += STORE_LIST_TTL_MS
    await expect(run('modules.store_list', {})).rejects.toMatchObject({ code: 'hub_unavailable' })
    down = false
    tamper = (_p, a) => ({ ...a, body: new TextEncoder().encode('{"modules":"none"}') })
    await expect(run('modules.store_list', {})).rejects.toMatchObject({ code: 'invalid_output' })
  })
})

describe('own and store modules never overwrite each other', () => {
  it('an own module blocks the store’s with the same id, also after it was removed', async () => {
    await importFile(hello('0.1.0'))
    await offer(hello('1.0.0'), COMMIT_A)
    expect((await run<StoreListing>('modules.store_list', {})).modules[0]!.action).toBe('blocked')
    await expect(click('modules.store_install', { id: 'hello', version: '1.0.0' })).rejects.toMatchObject({ message: expect.stringContaining('a module of its own') })
    await click('modules.remove', { id: 'hello' })
    expect((await run<StoreDetail>('modules.store_get', { id: 'hello' })).entry.action).toBe('blocked')
  })

  it('a file, an edit or a publish never touches a module from the store', async () => {
    await offer(hello('1.0.0'), COMMIT_A)
    await click('modules.store_install', { id: 'hello', version: '1.0.0' })
    await running('1.0.0')
    await expect(importFile(hello('2.0.0'))).rejects.toMatchObject({ message: expect.stringContaining('installed from the store') })
    await expect(run('modules.write_file', { id: 'hello', path: 'a.ts', content: 'x' })).rejects.toMatchObject({ message: expect.stringContaining('comes from the module store') })
    await expect(run('modules.scaffold', { id: 'hello', name: 'Hello', description: 'x' })).rejects.toMatchObject({ code: 'invalid_input' })
    await run('modules.accept_sharing', {})
    await expect(click('modules.store_add', { id: 'hello', commit: COMMIT_A, publisher: 'Me' })).rejects.toMatchObject({ message: expect.stringContaining('comes from the module store') })
    expect(await repo.exists('hello')).toBe(false)
  })

  it('an update signed for another publisher is refused', async () => {
    await offer(hello('1.0.0'), COMMIT_A)
    await click('modules.store_install', { id: 'hello', version: '1.0.0' })
    await running('1.0.0')
    // Another hub state hands the same id to someone else.
    hub = createMockHub(() => clock)
    await offer(hello('1.1.0'), COMMIT_B, generateInstallKey())
    await expect(click('modules.store_install', { id: 'hello', version: '1.1.0' })).rejects.toMatchObject({ message: expect.stringContaining('another publisher') })
    expect((await k.store.get('hello'))?.commit).toBe(COMMIT_A)
  })
})

describe('modules.import', () => {
  const BINARY = Uint8Array.from({ length: 4096 }, (_, i) => (i * 31) % 256)

  it('commits the file byte for byte, whatever its own git files say, as an own module', async () => {
    const files = [
      ...hello('1.0.0'),
      { path: 'assets/logo.png', content: BINARY },
      { path: 'crlf.txt', content: Buffer.from('a\r\nb\r\n') },
      { path: 'dist/out.js', content: Buffer.from('built\n') },
      { path: '.gitignore', content: Buffer.from('dist\n') },
      { path: '.gitattributes', content: Buffer.from('* text=auto eol=lf\n*.png filter=lfs\n') },
    ]
    const out = await importFile(files)
    expect(out).toMatchObject({ id: 'hello', name: 'Hello', version: '1.0.0', commit: expect.stringMatching(/^[0-9a-f]{40}$/) })
    const stored = await repo.files('hello', out.commit)
    expect(stored.map((f) => f.path).sort()).toEqual(files.map((f) => f.path).sort())
    for (const f of files) expect(Buffer.from(stored.find((s) => s.path === f.path)!.content).equals(Buffer.from(f.content)), f.path).toBe(true)
    expect(await k.store.get('hello')).toMatchObject({ origin: 'own', state: 'unpublished', ownerUserId: OWNER.id })
    // The normal path works from there.
    await run('modules.accept_sharing', {})
    expect(await run('modules.test', { id: 'hello', commit: out.commit })).toMatchObject({ passed: true })
  })

  it('a new version is a new commit; the same or a lower version, and uncommitted edits, are refused', async () => {
    const first = await importFile([...hello('1.0.0'), { path: 'old.txt', content: BINARY }])
    await expect(importFile(hello('1.0.0'))).rejects.toMatchObject({ message: expect.stringContaining('higher version') })
    await expect(importFile(hello('0.9.0'))).rejects.toMatchObject({ code: 'invalid_input' })
    await run('modules.write_file', { id: 'hello', path: 'draft.ts', content: 'x' })
    await expect(importFile(hello('1.1.0'))).rejects.toMatchObject({ message: expect.stringContaining('not committed yet') })
    expect(await repo.read('hello', 'draft.ts', null)).toBe('x')
    await run('modules.commit', { id: 'hello', message: 'Draft' })
    const second = await importFile(hello('1.1.0'))
    expect(second.commit).not.toBe(first.commit)
    expect((await repo.files('hello', second.commit)).map((f) => f.path)).not.toContain('old.txt')
    expect((await repo.files('hello', first.commit)).map((f) => f.path)).toContain('old.txt')
  })

  it('refuses a bad id, a manifest that is not valid and a hostile archive; nothing is written', async () => {
    const renamed = (id: string) => hello('1.0.0').map((f) => (f.path === 'module.yaml' ? { ...f, content: Buffer.from(Buffer.from(f.content).toString().replace(/^id: .*$/m, `id: ${id}`)) } : f))
    for (const id of ['kernel', 'x-foo', 'Upper', '../up']) await expect(importFile(renamed(id))).rejects.toMatchObject({ code: 'invalid_input', message: expect.stringContaining('module.yaml is not valid: id') })
    await expect(importFile([...hello('1.0.0'), { path: '../../evil', content: BINARY }])).rejects.toMatchObject({ message: expect.stringContaining('unsafe path') })
    expect(await k.store.list()).toEqual([])
    expect(await repo.exists('hello')).toBe(false)
  })
})

describe('adding to the store and taking out', () => {
  it('needs the sharing OK, publishes, submits, shows the review, and withdraws', async () => {
    const { commit } = await importFile(hello('1.0.0'))
    const input = { id: 'hello', commit, publisher: 'Kindred' }
    await run('modules.store_list', {})
    await expect(click('modules.store_add', input)).rejects.toMatchObject({ code: 'module_sharing_not_accepted' })
    await run('modules.accept_sharing', {})
    await expect(run('modules.store_add', input, AGENT)).rejects.toMatchObject({ code: 'approval_required' })
    expect(await click('modules.store_add', input)).toMatchObject({ submission: { module_id: 'hello', version: '1.0.0', publisher: 'Kindred', state: 'waiting' } })
    // The kept list was dropped: the submission shows at once.
    expect(await run('modules.store_list', {})).toMatchObject({ modules: [], submissions: [{ module_id: 'hello', state: 'waiting' }] })
    hub.decideSubmission('hello', 'approved')
    clock += STORE_LIST_TTL_MS
    expect((await run<StoreListing>('modules.store_list', {})).modules[0]).toMatchObject({ mine: true, installedVersion: null, action: 'install' })
    // The own module, from the store: it stays an own one.
    await click('modules.store_install', { id: 'hello', version: '1.0.0' })
    await running('1.0.0')
    expect(await k.store.get('hello')).toMatchObject({ origin: 'own', commit })
    expect(await click('modules.store_withdraw', { id: 'hello' })).toEqual({ id: 'hello', withdrawn: true })
    expect((await run<StoreListing>('modules.store_list', {})).modules).toEqual([])
    expect(await k.store.get('hello')).toMatchObject({ commit })
  })

  it('an id that belongs to another publisher is refused in the hub’s words', async () => {
    await offer(hello('1.0.0'), COMMIT_A)
    const { commit } = await importFile(hello('2.0.0'))
    await run('modules.accept_sharing', {})
    await expect(click('modules.store_add', { id: 'hello', commit, publisher: 'Me' })).rejects.toMatchObject({ code: 'invalid_input', message: expect.stringContaining('belongs to another publisher') })
    await expect(click('modules.store_withdraw', { id: 'hello' })).rejects.toMatchObject({ code: 'permission_denied' })
  })
})

describe('modules.secret_set', () => {
  const VALUE = 'never-to-be-seen-7Qm2'

  it('hands a declared key to ee, for an admin at their keyboard only, and shows the value nowhere', async () => {
    await offer(hello('1.0.0', asksMore), COMMIT_A)
    await expect(run('modules.secret_set', { id: 'hello', name: 'API_KEY', secret: VALUE })).rejects.toMatchObject({ code: 'unknown_module' })
    await click('modules.store_install', { id: 'hello', version: '1.0.0' })
    await running('1.0.0')
    expect(await run('modules.secret_set', { id: 'hello', name: 'API_KEY', secret: VALUE })).toEqual({ id: 'hello', name: 'API_KEY', set: true })
    expect((k.workload as FakeModuleWorkload).secrets.get('hello')).toEqual({ API_KEY: VALUE })
    await expect(run('modules.secret_set', { id: 'hello', name: 'API_KEY', secret: VALUE }, AGENT)).rejects.toMatchObject({ code: 'human_decision_required' })
    // Name and value swapped: the refusal repeats neither.
    const swapped = (await run('modules.secret_set', { id: 'hello', name: VALUE, secret: 'API_KEY' }).catch((e: unknown) => e)) as Error & { details: unknown }
    expect(swapped).toMatchObject({ code: 'module_use_undeclared' })
    expect(swapped.message + JSON.stringify(swapped.details)).not.toContain(VALUE)
    // Whatever copies a call (an approval record, a log line) hides the value by the field's name.
    expect(JSON.stringify(redactForLog({ id: 'hello', name: 'API_KEY', secret: VALUE }))).not.toContain(VALUE)
    expect(JSON.stringify([k.eventSink.events, await k.approvals.listPending(), await k.store.list(), (k.workload as FakeModuleWorkload).calls])).not.toContain(VALUE)
  })
})
