import type { FetchLike } from './download'
import { generateKeyPairSync, sign } from 'node:crypto'
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import postgres from 'postgres'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { InMemoryApprovalStore } from '$lib/kernel/approvals'
import { InMemoryEventSink } from '$lib/kernel/events'
import { InMemoryActivationStore, ModuleRegistry } from '$lib/kernel/modules'
import { KernelRegistry } from '$lib/kernel/registry'
import type { ToolContext } from '$lib/kernel/types'
import { BACKUP_PLACEHOLDER, sha256Hex } from '../../../ee/src/release-key'
import { packBundle } from '../../../scripts/module-release-pack.mjs'
import { dropModuleDb, ModuleDatabases } from '$lib/server/module-db'
import { createOfficialModuleHost } from './boot'
import { createModuleLoader, type OfficialToolContext } from './loader'
import { clearLoadedModules, getLoadedModule } from './mount-table'
import { clearPorts, getPort, onPortChange, providedPorts } from './ports'
import { clearModuleSubscriptions, moduleSubscriptions } from './subscriptions'
import { HOST_SURFACE_SHA256 } from './surface.generated'

/**
 * The official-module loader against the test DB (needs DATABASE_URL with migration 0206; skipped
 * without it), on the hand-written bundles in fixtures/relfix/{0.1.0,0.2.0}. Each test copies them
 * under node_modules/.cache (so their `import 'zod'` resolves, and a fresh path means a fresh
 * native import) and stamps the core's current host-surface hash into the copy's module.json.
 */

const url = process.env.DATABASE_URL?.trim()
/** Each module's own schema + role on the test DB (one fixed test password). */
const dbPools: ModuleDatabases[] = []
let ownerPool: postgres.Sql | null = null
function dbs(): ModuleDatabases {
  ownerPool ??= postgres(url!, { prepare: false, max: 2, onnotice: () => {} })
  const d = new ModuleDatabases({ owner: ownerPool, ownerUrl: url!, password: () => 'ab'.repeat(16) })
  dbPools.push(d)
  return d
}
afterAll(async () => {
  await Promise.all(dbPools.map((d) => d.close()))
  await ownerPool?.end()
})
const FIXTURES = join(import.meta.dirname, 'fixtures')
const CACHE = join(process.cwd(), 'node_modules', '.cache', 'module-host-fixtures')
const ctx: ToolContext = {
  principal: { id: 'u-owner', kind: 'human', roles: ['admin'] },
  requestId: 'r1',
}
type Probe = {
  events: string[]
  failStart: string | null
  /** Holds a version's start() open until the promise settles (the fixtures await it). */
  startGate?: Record<string, Promise<void>>
  /** The event types relfix 0.2.0 subscribes to (none when unset). */
  subscribe?: string[]
}
const probe = (): Probe => (globalThis as unknown as { __relfix: Probe }).__relfix

/** Holds `version`'s start() open for `ms`, so a swap to it is slow. */
function slowStart(version: string, ms: number): void {
  probe().startGate = {
    ...probe().startGate,
    [version]: new Promise((r) => setTimeout(r, ms)),
  }
}

let run = 0
/** A fresh dist root holding both fixture versions; `edit` patches a version's module.json. */
function distRoot(
  edit: (version: string, json: Record<string, unknown>) => void = () => {},
): string {
  const root = join(CACHE, `${process.pid}-${Date.now()}-${run++}`)
  mkdirSync(root, { recursive: true })
  cpSync(join(FIXTURES, 'relfix'), join(root, 'relfix'), { recursive: true })
  for (const v of ['0.1.0', '0.2.0']) {
    const p = join(root, 'relfix', v, 'module.json')
    const json = JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>
    json.hostSurface = HOST_SURFACE_SHA256
    edit(v, json)
    writeFileSync(p, JSON.stringify(json))
  }
  writeFileSync(join(root, 'DISTRIBUTION.json'), JSON.stringify({ modules: { relfix: '0.1.0' } }))
  return root
}

function kernel(): OfficialToolContext {
  const activations = new InMemoryActivationStore()
  return {
    registry: new KernelRegistry({ activationStore: activations }),
    modules: new ModuleRegistry(activations),
    activations,
    eventSink: new InMemoryEventSink(),
    approvals: new InMemoryApprovalStore(),
  }
}

describe.skipIf(!url)('official-module loader (Postgres)', () => {
  let sql: postgres.Sql
  const quiet = { log: () => {}, logError: () => {} }

  const reset = async () => {
    await sql`DROP TABLE IF EXISTS relfix_items`
    await dropModuleDb(sql, 'relfix')
    await dropModuleDb(sql, 'tickfix')
    await sql`DELETE FROM kernel_official_modules WHERE id = 'relfix'`
  }

  beforeAll(() => {
    sql = postgres(url!, { prepare: false, max: 2, onnotice: () => {} })
  })
  beforeEach(async () => {
    await reset()
    clearLoadedModules()
    clearPorts()
    ;(globalThis as unknown as { __relfix: Probe }).__relfix = { events: [], failStart: null }
  })
  afterAll(async () => {
    await reset()
    clearLoadedModules()
    await sql.end()
    rmSync(CACHE, { recursive: true, force: true })
  })

  it('loads a version: its tools run through the registry, it is in the mount table, its migrations are applied once and recorded', async () => {
    const root = distRoot()
    const k = kernel()
    await k.activations.set('relfix', true)
    const loader = createModuleLoader({ kernel: k, databases: dbs(), log: () => {} })
    await loader.loadVersion(join(root, 'relfix', '0.1.0'))

    expect(await k.registry.execute('relfix.hello', {}, ctx)).toEqual({ version: '0.1.0' })
    expect(getLoadedModule('relfix')?.version).toBe('0.1.0')
    expect(k.modules.isOfficialModule('relfix')).toBe(true)
    expect(probe().events).toEqual(['start 0.1.0'])
    const rows =
      await sql`SELECT tag FROM drizzle.__ee_module_migrations WHERE module_id = 'relfix' ORDER BY tag`
    expect(rows.map((r) => r.tag)).toEqual(['0001_relfix_init'])

    // Loading the same version again applies nothing new.
    await loader.loadVersion(join(root, 'relfix', '0.1.0'))
    expect(
      (
        await sql`SELECT count(*)::int AS n FROM drizzle.__ee_module_migrations WHERE module_id = 'relfix'`
      )[0].n,
    ).toBe(1)
  })

  it('swaps 0.1.0 → 0.2.0 → 0.1.0 with no restart: tools change, stop/start run in order, the newer migration is applied', async () => {
    const root = distRoot()
    const k = kernel()
    await k.activations.set('relfix', true)
    const loader = createModuleLoader({ kernel: k, databases: dbs(), log: () => {} })
    await loader.loadVersion(join(root, 'relfix', '0.1.0'))
    await loader.loadVersion(join(root, 'relfix', '0.2.0'))

    expect(await k.registry.execute('relfix.hello', {}, ctx)).toEqual({ version: '0.2.0' })
    expect(await k.registry.execute('relfix.shout', { word: 'hi' }, ctx)).toEqual({ word: 'HI' })
    const cols =
      await sql`SELECT column_name FROM information_schema.columns WHERE table_schema = 'mod_relfix' AND table_name = 'relfix_items' ORDER BY column_name`
    expect(cols.map((c) => c.column_name)).toEqual(['id', 'note'])

    await loader.loadVersion(join(root, 'relfix', '0.1.0'))
    expect(await k.registry.execute('relfix.hello', {}, ctx)).toEqual({ version: '0.1.0' })
    expect(k.registry.get('relfix.shout')).toBeUndefined()
    expect(probe().events).toEqual([
      'start 0.1.0',
      'stop 0.1.0',
      'start 0.2.0',
      'stop 0.2.0',
      'start 0.1.0',
    ])
  })

  it('ports (§11): provided on load, a swap serves the new impl at call time, a failed swap restores the old one; start gets the ctx', async () => {
    const root = distRoot()
    const k = kernel()
    await k.activations.set('relfix', true)
    const loader = createModuleLoader({ kernel: k, databases: dbs(), log: () => {} })
    type V = { version: () => string }
    const now = async () => (await getPort<V>('relfix.version', k.activations)).version()

    await loader.loadVersion(join(root, 'relfix', '0.1.0'))
    expect(await now()).toBe('0.1.0')
    expect((probe() as Probe & { startCtx?: string }).startCtx).toBe('function')
    await loader.loadVersion(join(root, 'relfix', '0.2.0'))
    expect(await now()).toBe('0.2.0')

    probe().failStart = '0.1.0'
    await expect(loader.loadVersion(join(root, 'relfix', '0.1.0'))).rejects.toThrow(
      /version 0\.2\.0 runs again/,
    )
    expect(await now()).toBe('0.2.0')
    expect(providedPorts('relfix')).toEqual(['relfix.version'])
  })

  it('event subscriptions: a loaded version registers its handlers, a swap replaces them, an unknown type refuses the version', async () => {
    const root = distRoot()
    const k = kernel()
    await k.activations.set('relfix', true)
    const loader = createModuleLoader({ kernel: k, databases: dbs(), log: () => {} })
    const relfix = () => moduleSubscriptions().filter((s) => s.moduleId === 'relfix')
    try {
      probe().subscribe = ['contacts.updated', 'contacts.created']
      await loader.loadVersion(join(root, 'relfix', '0.2.0'))
      expect(relfix()).toEqual([{ moduleId: 'relfix', version: '0.2.0', types: ['contacts.created', 'contacts.updated'] }])
      await loader.loadVersion(join(root, 'relfix', '0.1.0'))
      expect(relfix()).toEqual([])

      probe().subscribe = ['contacts.renamed_everything']
      await expect(loader.loadVersion(join(root, 'relfix', '0.2.0'))).rejects.toThrow(
        /subscribes to the event type "contacts\.renamed_everything", which is not in the kernel event catalog/,
      )
      expect(getLoadedModule('relfix')?.version).toBe('0.1.0')
      expect(relfix()).toEqual([])
    } finally {
      clearModuleSubscriptions('relfix')
    }
  })

  it('refuses a bundle whose ports(ctx) differ from module.json, leaving the running version alone', async () => {
    const root = distRoot((v, json) => {
      if (v === '0.2.0') json.ports = []
    })
    const k = kernel()
    await k.activations.set('relfix', true)
    const loader = createModuleLoader({ kernel: k, databases: dbs(), log: () => {} })
    await loader.loadVersion(join(root, 'relfix', '0.1.0'))
    await expect(loader.loadVersion(join(root, 'relfix', '0.2.0'))).rejects.toThrow(
      /ports\(ctx\) provides \[relfix\.version\], module\.json lists \[\]/,
    )
    expect(getLoadedModule('relfix')?.version).toBe('0.1.0')
  })

  it('a failed swap (the new start throws) puts the old version back: tools, manifest, mount and start', async () => {
    const root = distRoot()
    const k = kernel()
    await k.activations.set('relfix', true)
    const loader = createModuleLoader({ kernel: k, databases: dbs(), log: () => {} })
    await loader.loadVersion(join(root, 'relfix', '0.1.0'))
    probe().failStart = '0.2.0'

    await expect(loader.loadVersion(join(root, 'relfix', '0.2.0'))).rejects.toThrow(
      /relfix 0\.2\.0 could not be swapped in .*start of 0\.2\.0 failed on purpose; version 0\.1\.0 runs again/,
    )
    expect(await k.registry.execute('relfix.hello', {}, ctx)).toEqual({ version: '0.1.0' })
    expect(k.registry.get('relfix.shout')).toBeUndefined()
    expect(getLoadedModule('relfix')?.version).toBe('0.1.0')
    expect(k.modules.get('relfix')?.version).toBe('0.1.0')
    expect(probe().events).toEqual([
      'start 0.1.0',
      'stop 0.1.0',
      'start 0.2.0',
      'stop 0.2.0',
      'start 0.1.0',
    ])
  })

  it('swaps wait for each other: two loads fired together run one after the other, the later call wins (mount, tools, port, port watchers)', async () => {
    const root = distRoot()
    const k = kernel()
    await k.activations.set('relfix', true)
    const loader = createModuleLoader({ kernel: k, databases: dbs(), log: () => {} })
    type V = { version: () => string }
    // A consumer re-acquiring the port on every change: the last one it saw is what it holds.
    let held: Promise<string | null> = Promise.resolve(null)
    const off = onPortChange('relfix.version', () => {
      held = getPort<V>('relfix.version', k.activations).then(
        (p) => p.version(),
        () => null,
      )
    })
    slowStart('0.1.0', 150)

    const first = loader.loadVersion(join(root, 'relfix', '0.1.0'))
    const second = loader.loadVersion(join(root, 'relfix', '0.2.0'))
    expect((await first).version).toBe('0.1.0')
    expect((await second).version).toBe('0.2.0')
    off()

    // 0.1.0 finished starting before anything touched it; only then 0.2.0 swapped in.
    expect(probe().events).toEqual(['start 0.1.0', 'started 0.1.0', 'stop 0.1.0', 'start 0.2.0'])
    expect(getLoadedModule('relfix')?.version).toBe('0.2.0')
    expect(k.modules.get('relfix')?.version).toBe('0.2.0')
    expect(await k.registry.execute('relfix.hello', {}, ctx)).toEqual({ version: '0.2.0' })
    expect((await getPort<V>('relfix.version', k.activations)).version()).toBe('0.2.0')
    expect(await held).toBe('0.2.0')
    expect(loader.loadedTools('relfix').map((t) => t.name)).toContain('relfix.shout')
  })

  it('a swap that fails does not wedge the swaps queued behind it: the failure rejects to its caller, the next swap still runs', async () => {
    const root = distRoot()
    const k = kernel()
    await k.activations.set('relfix', true)
    const loader = createModuleLoader({ kernel: k, databases: dbs(), log: () => {} })
    slowStart('0.1.0', 150)
    probe().failStart = '0.1.0'

    const first = loader.loadVersion(join(root, 'relfix', '0.1.0'))
    const second = loader.loadVersion(join(root, 'relfix', '0.2.0'))
    await expect(first).rejects.toThrow(
      /relfix 0\.1\.0 could not be swapped in .*start of 0\.1\.0 failed on purpose; nothing was loaded/,
    )
    expect((await second).version).toBe('0.2.0')
    expect(probe().events).toEqual(['start 0.1.0', 'started 0.1.0', 'stop 0.1.0', 'start 0.2.0'])
    expect(getLoadedModule('relfix')?.version).toBe('0.2.0')
    expect(await k.registry.execute('relfix.hello', {}, ctx)).toEqual({ version: '0.2.0' })
    expect(providedPorts('relfix')).toEqual(['relfix.version'])
  })

  it('refuses a bundle built for another host surface or another core-api, leaving the running version alone', async () => {
    const root = distRoot((v, json) => {
      if (v === '0.2.0') json.hostSurface = 'f'.repeat(64)
    })
    const k = kernel()
    await k.activations.set('relfix', true)
    const loader = createModuleLoader({ kernel: k, databases: dbs(), log: () => {} })
    await loader.loadVersion(join(root, 'relfix', '0.1.0'))
    await expect(loader.loadVersion(join(root, 'relfix', '0.2.0'))).rejects.toThrow(
      /built against host surface ffffffffffff….*not loaded/,
    )

    const core = distRoot((v, json) => {
      if (v === '0.2.0') json.coreApi = '^2.0.0'
    })
    await expect(loader.loadVersion(join(core, 'relfix', '0.2.0'))).rejects.toThrow(
      /needs core-api \^2\.0\.0, but this core is 1\./,
    )
    expect(await k.registry.execute('relfix.hello', {}, ctx)).toEqual({ version: '0.1.0' })
    expect(probe().events).toEqual(['start 0.1.0'])
    // Refused before its migrations ran.
    expect(
      (
        await sql`SELECT count(*)::int AS n FROM drizzle.__ee_module_migrations WHERE module_id = 'relfix'`
      )[0].n,
    ).toBe(1)
  })

  it('loads a bundle on the SDK only (usesHostSurface: false) whatever this core host surface is; refuses an inconsistent one', async () => {
    const root = distRoot((v, json) => {
      if (v === '0.2.0') {
        delete json.hostSurface
        json.usesHostSurface = false
      }
    })
    const k = kernel()
    await k.activations.set('relfix', true)
    const loader = createModuleLoader({ kernel: k, databases: dbs(), log: () => {} })
    expect((await loader.loadVersion(join(root, 'relfix', '0.2.0'))).version).toBe('0.2.0')

    const bad = distRoot((v, json) => {
      if (v === '0.1.0') json.usesHostSurface = false
    })
    await expect(loader.loadVersion(join(bad, 'relfix', '0.1.0'))).rejects.toThrow(/must carry no hostSurface/)
    expect(getLoadedModule('relfix')?.version).toBe('0.2.0')
  })

  it('refuses a recorded migration whose file changed', async () => {
    const root = distRoot()
    const k = kernel()
    const loader = createModuleLoader({ kernel: k, databases: dbs(), log: () => {} })
    await loader.loadVersion(join(root, 'relfix', '0.1.0'))
    writeFileSync(
      join(root, 'relfix', '0.2.0', 'migrations', '0001_relfix_init.sql'),
      'SELECT 1;\n',
    )
    await expect(loader.loadVersion(join(root, 'relfix', '0.2.0'))).rejects.toThrow(
      /0001_relfix_init was already applied with other contents/,
    )
  })

  it('host: boot loads the DISTRIBUTION version, install records the previous one, rollback goes back to it', async () => {
    const root = distRoot()
    const k = kernel()
    await k.activations.set('relfix', true)
    const host = createOfficialModuleHost({ kernel: k, sql, databases: dbs(), root, ...quiet })
    expect(await host.loadAll()).toEqual({ loaded: ['relfix'], failed: [] })
    expect(getLoadedModule('relfix')?.version).toBe('0.1.0')

    expect(await host.install('relfix', '0.2.0', 'human:u-owner')).toEqual({
      id: 'relfix',
      version: '0.2.0',
      previousVersion: '0.1.0',
    })
    const status = await host.status()
    expect(status.modules).toEqual([
      {
        id: 'relfix',
        loaded: { version: '0.2.0', mounts: [{ prefix: '/m/relfix', kind: 'page' }] },
        recorded: expect.objectContaining({
          version: '0.2.0',
          previousVersion: '0.1.0',
          installedBy: 'human:u-owner',
        }),
        distribution: '0.1.0',
        available: ['0.1.0', '0.2.0'],
      },
    ])

    expect(await host.rollback('relfix', 'human:u-owner')).toEqual({
      id: 'relfix',
      version: '0.1.0',
      previousVersion: '0.2.0',
    })
    expect(await k.registry.execute('relfix.hello', {}, ctx)).toEqual({ version: '0.1.0' })

    // A fresh process (new kernel, empty mount table) loads the RECORDED version.
    clearLoadedModules()
    await host.install('relfix', '0.2.0', null)
    clearLoadedModules()
    const k2 = kernel()
    await createOfficialModuleHost({ kernel: k2, sql, databases: dbs(), root, ...quiet }).loadAll()
    expect(getLoadedModule('relfix')?.version).toBe('0.2.0')
  })

  it('host: a core that ships a newer version than the installed one wins at boot, and there is no rollback past it', async () => {
    const root = distRoot()
    await sql`INSERT INTO kernel_official_modules (id, version, previous_version) VALUES ('relfix', '0.1.0', '0.0.9')`
    writeFileSync(join(root, 'DISTRIBUTION.json'), JSON.stringify({ modules: { relfix: '0.2.0' } }))
    const host = createOfficialModuleHost({ kernel: kernel(), sql, databases: dbs(), root, ...quiet })
    expect(await host.loadAll()).toEqual({ loaded: ['relfix'], failed: [] })
    expect(getLoadedModule('relfix')?.version).toBe('0.2.0')
    await expect(host.rollback('relfix', null)).rejects.toThrow(/runs 0\.2\.0, which came with eigenEnterprise/)
    expect(getLoadedModule('relfix')?.version).toBe('0.2.0')
  })

  it('host: a version someone went back from does not return with a restart', async () => {
    const root = distRoot()
    writeFileSync(join(root, 'DISTRIBUTION.json'), JSON.stringify({ modules: { relfix: '0.2.0' } }))
    await sql`INSERT INTO kernel_official_modules (id, version, previous_version) VALUES ('relfix', '0.1.0', '0.2.0')`
    const host = createOfficialModuleHost({ kernel: kernel(), sql, databases: dbs(), root, ...quiet })
    await host.loadAll()
    expect(getLoadedModule('relfix')?.version).toBe('0.1.0')
  })

  it('host: an install and a rollback fired together run in order; the rollback sees what the install recorded', async () => {
    const root = distRoot()
    const k = kernel()
    await k.activations.set('relfix', true)
    const host = createOfficialModuleHost({ kernel: k, sql, databases: dbs(), root, ...quiet })
    await host.loadAll()
    slowStart('0.2.0', 150)

    const install = host.install('relfix', '0.2.0', 'human:u-owner')
    const rollback = host.rollback('relfix', 'human:u-owner')
    expect(await install).toEqual({ id: 'relfix', version: '0.2.0', previousVersion: '0.1.0' })
    expect(await rollback).toEqual({ id: 'relfix', version: '0.1.0', previousVersion: '0.2.0' })
    expect(probe().events).toEqual([
      'start 0.1.0',
      'stop 0.1.0',
      'start 0.2.0',
      'started 0.2.0',
      'stop 0.2.0',
      'start 0.1.0',
    ])
    expect(getLoadedModule('relfix')?.version).toBe('0.1.0')
    expect(await k.registry.execute('relfix.hello', {}, ctx)).toEqual({ version: '0.1.0' })
    const status = await host.status()
    expect(status.modules[0].recorded).toEqual(
      expect.objectContaining({ version: '0.1.0', previousVersion: '0.2.0' }),
    )
  })

  it('host: rollback is refused past an -- ee:contract migration', async () => {
    const root = distRoot()
    writeFileSync(
      join(root, 'relfix', '0.2.0', 'migrations', '0002_relfix_note.sql'),
      '-- ee:contract\nALTER TABLE "relfix_items" ADD COLUMN IF NOT EXISTS "note" text;\n',
    )
    const k = kernel()
    const host = createOfficialModuleHost({ kernel: k, sql, databases: dbs(), root, ...quiet })
    await host.loadAll()
    await host.install('relfix', '0.2.0', null)
    await expect(host.rollback('relfix', null)).rejects.toThrow(
      /cannot roll back from 0\.2\.0 to 0\.1\.0: migration 0002_relfix_note, applied after 0\.1\.0, is -- ee:contract/,
    )
    expect(getLoadedModule('relfix')?.version).toBe('0.2.0')
  })

  it('host: a recorded version whose bundle is missing fails loudly for that module only; no modules-dist is no modules', async () => {
    const root = distRoot()
    await sql`INSERT INTO kernel_official_modules (id, version) VALUES ('relfix', '9.9.9')`
    const errors: string[] = []
    const host = createOfficialModuleHost({
      kernel: kernel(),
      sql, databases: dbs(),
      root,
      log: () => {},
      logError: (l) => errors.push(l),
    })
    const out = await host.loadAll()
    expect(out.loaded).toEqual([])
    expect(out.failed[0].error).toMatch(/relfix 9\.9\.9 has no bundle at/)
    expect(errors[0]).toMatch(/official module relfix 9\.9\.9 did NOT load/)

    await sql`DELETE FROM kernel_official_modules WHERE id = 'relfix'`
    const lines: string[] = []
    const none = createOfficialModuleHost({
      kernel: kernel(),
      sql, databases: dbs(),
      root: join(root, 'nope'),
      log: (l) => lines.push(l),
      logError: () => {},
    })
    expect(await none.loadAll()).toEqual({ loaded: [], failed: [] })
    expect(lines).toEqual([expect.stringMatching(/no official modules: .*nope does not exist/)])
  })

  it('a re-composed boot in the same process (Vite re-evaluating the dev server) stops the previous boot’s modules and loads them bound to the current core', async () => {
    const root = join(CACHE, `${process.pid}-${Date.now()}-${run++}`)
    const dir = join(root, 'tickfix', '1.0.0')
    cpSync(join(FIXTURES, 'tickfix', '1.0.0'), dir, { recursive: true })
    const p = join(dir, 'module.json')
    writeFileSync(
      p,
      JSON.stringify({ ...JSON.parse(readFileSync(p, 'utf8')), hostSurface: HOST_SURFACE_SHA256 }),
    )
    writeFileSync(join(root, 'DISTRIBUTION.json'), JSON.stringify({ modules: { tickfix: '1.0.0' } }))
    const errors: string[] = []
    const deps = (k: OfficialToolContext) => ({
      kernel: k,
      sql,
      databases: dbs(),
      root,
      installedRoot: null,
      log: () => {},
      logError: (l: string) => errors.push(l),
    })

    const first = await import('./boot')
    const ticks1 = await import('$lib/server/job-queue/module-ticks')
    const firstHost = await first.startOfficialModules(deps(kernel()))
    expect(errors).toEqual([])
    expect(ticks1.moduleTick('tickfix')).not.toBeNull()

    // Vite's SSR full reload: every core module evaluates again (a fresh mount table, tick
    // registry, host surface), and the new hooks boot again; the process and its imports stay.
    vi.resetModules()
    const second = await import('./boot')
    const ticks2 = await import('$lib/server/job-queue/module-ticks')
    const table2 = await import('./mount-table')
    expect(ticks2).not.toBe(ticks1)
    const secondHost = await second.startOfficialModules(deps(kernel()))
    try {
      expect(errors).toEqual([])
      expect(table2.getLoadedModule('tickfix')?.version).toBe('1.0.0')
      expect(firstHost.loader.loadedTools('tickfix')).toEqual([])
      // The module runs on the core that loaded it now; the previous boot's copy is stopped.
      expect(ticks2.moduleTick('tickfix')).not.toBeNull()
      expect(ticks1.moduleTick('tickfix')).toBeNull()
      expect(second.officialModuleHost()).toBe(secondHost)
    } finally {
      await secondHost.loader.stopAll()
    }
    expect(ticks2.moduleTick('tickfix')).toBeNull()
    expect(table2.getLoadedModule('tickfix')).toBeUndefined()
  })
})

/**
 * kernel.module_release_install end to end (needs DATABASE_URL with migration 0206; skipped
 * without it): the core ships relfix 0.1.0 in modules-dist/, 0.2.0 is only released (a GitHub
 * release served by a fake fetch, signed with a test key). Install downloads, verifies, unpacks
 * into the installed root and loads it through the real loader.
 */

const RELFIX = join(import.meta.dirname, 'fixtures', 'relfix')
const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const keys = {
  current: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  backup: BACKUP_PLACEHOLDER,
}
const other = generateKeyPairSync('ed25519').privateKey
const BASE = 'https://github.com/o/r/releases/download/mod%2Frelfix%2Fv0.2.0'

const scratch = mkdtempSync(join(tmpdir(), 'module-install-'))

/** A bundle copy with the core's host-surface hash (fixtures carry zeros). */
function stamped(version: string, into: string): string {
  const dir = join(into, version)
  cpSync(join(RELFIX, version), dir, { recursive: true })
  const p = join(dir, 'module.json')
  writeFileSync(
    p,
    JSON.stringify({ ...JSON.parse(readFileSync(p, 'utf8')), hostSurface: HOST_SURFACE_SHA256 }),
  )
  return dir
}

function released(signWith = privateKey, base = BASE) {
  const tarball = packBundle(stamped('0.2.0', mkdtempSync(join(scratch, 'src-'))))
  const sums = `${sha256Hex(tarball)}  relfix-0.2.0.tar.gz\n`
  const files: Record<string, Buffer | string> = {
    [`${base}/SHA256SUMS`]: sums,
    [`${base}/SHA256SUMS.sig`]: sign(null, Buffer.from(sums), signWith).toString('base64'),
    [`${base}/relfix-0.2.0.tar.gz`]: tarball,
  }
  const fetch: FetchLike = async (u) =>
    files[u] === undefined ? new Response('no', { status: 404 }) : new Response(files[u])
  return fetch
}

describe.skipIf(!url)('kernel.module_release_install from a release source (Postgres)', () => {
  let sql: postgres.Sql
  let root: string
  let installedRoot: string
  const quiet = { log: () => {}, logError: () => {} }

  const reset = async () => {
    await sql`DROP TABLE IF EXISTS relfix_items`
    await dropModuleDb(sql, 'relfix')
    await dropModuleDb(sql, 'tickfix')
    await sql`DELETE FROM kernel_official_modules WHERE id = 'relfix'`
  }
  const host = (
    fetch: FetchLike,
    source: Awaited<
      ReturnType<NonNullable<Parameters<typeof createOfficialModuleHost>[0]['releaseSource']>>
    > = { kind: 'github', repo: 'o/r' },
  ) =>
    createOfficialModuleHost({
      kernel: kernel(),
      sql, databases: dbs(),
      root,
      installedRoot,
      releaseSource: async () => source,
      fetch,
      releaseKeys: keys,
      ...quiet,
    })

  beforeAll(() => {
    sql = postgres(url!, { prepare: false, max: 2, onnotice: () => {} })
  })
  beforeEach(async () => {
    await reset()
    clearLoadedModules()
    ;(globalThis as unknown as { __relfix: unknown }).__relfix = { events: [], failStart: null }
    root = mkdtempSync(join(scratch, 'dist-'))
    mkdirSync(join(root, 'relfix'))
    stamped('0.1.0', join(root, 'relfix'))
    writeFileSync(join(root, 'DISTRIBUTION.json'), JSON.stringify({ modules: { relfix: '0.1.0' } }))
    installedRoot = join(mkdtempSync(join(scratch, 'state-')), 'official-modules')
  })
  afterAll(async () => {
    await reset()
    clearLoadedModules()
    await sql.end()
    rmSync(scratch, { recursive: true, force: true })
  })

  it('installs a module pinned in modules.lock.json from its own repo (v<version>), never from the release source', async () => {
    const h = createOfficialModuleHost({
      kernel: kernel(),
      sql,
      databases: dbs(),
      root,
      installedRoot,
      releaseSource: async () => {
        throw new Error('the release source must not be asked for a module the lock pins')
      },
      moduleRepos: () => new Map([['relfix', 'o/ee-mod-relfix']]),
      fetch: released(privateKey, 'https://github.com/o/ee-mod-relfix/releases/download/v0.2.0'),
      releaseKeys: keys,
      ...quiet,
    })
    await h.loadAll()
    expect(await h.install('relfix', '0.2.0', 'human:u-owner')).toMatchObject({ version: '0.2.0' })
    expect(getLoadedModule('relfix')?.version).toBe('0.2.0')
  })

  it('downloads, verifies, unpacks and loads a released version; boot loads it again from the installed root', async () => {
    const h = host(released())
    const k = h.loader
    await h.loadAll()
    expect(getLoadedModule('relfix')?.version).toBe('0.1.0')

    expect(await h.install('relfix', '0.2.0', 'human:u-owner')).toEqual({
      id: 'relfix',
      version: '0.2.0',
      previousVersion: '0.1.0',
    })
    expect(getLoadedModule('relfix')?.version).toBe('0.2.0')
    expect(k.loadedTools('relfix').map((t) => t.name)).toContain('relfix.shout')
    expect(existsSync(join(installedRoot, 'relfix', '0.2.0', 'server.mjs'))).toBe(true)
    expect(readdirSync(join(installedRoot, 'relfix'))).toEqual(['0.2.0'])
    expect(lstatSync(join(installedRoot, 'node_modules')).isSymbolicLink()).toBe(true)
    expect(readlinkSync(join(installedRoot, 'node_modules'))).toBe(
      join(process.cwd(), 'node_modules'),
    )
    expect((await h.status()).modules.find((m) => m.id === 'relfix')?.available).toEqual([
      '0.1.0',
      '0.2.0',
    ])

    // A fresh process: boot loads the recorded 0.2.0 from the installed root, with no network.
    clearLoadedModules()
    const noNetwork: FetchLike = async () => {
      throw new Error('boot must not download')
    }
    const again = host(noNetwork)
    expect(await again.loadAll()).toEqual({ loaded: ['relfix'], failed: [] })
    expect(getLoadedModule('relfix')?.version).toBe('0.2.0')
    expect(
      await again.loader
        .loadedTools('relfix')
        .find((t) => t.name === 'relfix.hello')
        ?.handler(ctx, {}),
    ).toEqual({ version: '0.2.0' })
  })

  it('refuses a release signed by another key, keeps the running version and writes nothing', async () => {
    const h = host(released(other))
    await h.loadAll()
    await expect(h.install('relfix', '0.2.0', 'human:u-owner')).rejects.toThrow(
      /module relfix 0\.2\.0 is refused: the release SHA256SUMS is not signed by the eigenEnterprise release key/,
    )
    expect(getLoadedModule('relfix')?.version).toBe('0.1.0')
    expect(existsSync(join(installedRoot, 'relfix', '0.2.0'))).toBe(false)
  })

  it('says so when the box has no release source, or no installed root', async () => {
    const h = host(released(), null)
    await expect(h.install('relfix', '0.2.0', null)).rejects.toThrow(
      /this server does not know where its releases come from/,
    )
    const none = createOfficialModuleHost({
      kernel: kernel(),
      sql, databases: dbs(),
      root,
      installedRoot: null,
      releaseKeys: keys,
      ...quiet,
    })
    await expect(none.install('relfix', '0.2.0', null)).rejects.toThrow(/\$EE_STATE_DIR is not set/)
  })
})
