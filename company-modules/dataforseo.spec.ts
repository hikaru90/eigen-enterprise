import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { load, CORE_SCHEMA } from 'js-yaml'
import postgres from 'postgres'
import { afterAll, describe, expect, it } from 'vitest'
import { CORE_API_VERSION } from '../contracts/core-api-version'
import { bundleFromDirectory, readBundle, type BundleEntry } from '../contracts/module-bundle'
import { manifestCatalogGaps, safeParseModuleManifest, safeParseModuleManifestYaml, satisfiesCoreApi, type ModuleManifestV1 } from '../contracts/module-manifest'
import { wideningOf } from '../src/lib/core-modules/company-modules/widening'
import { scanSecrets } from '../scripts/oss-operator-secret-keys.mjs'
import { moduleHubCatalog } from '../src/lib/module-hub/catalog'
import { lintMigrations } from '../scripts/check-migrations.mjs'
import { bundleMigrations } from '../src/lib/kernel/module-host/migrations'
import { pgStore } from './dataforseo/src/store-pg.ts'
import { storeContract } from './dataforseo/tests/store-contract.ts'
import { connectModuleDb, type ModuleDb } from './dataforseo/vendor/eigen-sdk/module-db.ts'

/**
 * The company-module checks of the DataForSEO module (company-modules/dataforseo), as eigenEnterprise
 * runs them on a deploy and the Module hub on a publish: module.yaml against the manifest parser,
 * the deploy's widening list, what the hub's publish checks read in the folder's bundle (the module-hub
 * module's checkPublish lives in hikaru90/ee-mod-module-hub: here, the bundle, manifest, licence,
 * core-api, uses and secrets facts it checks, on the core's contracts), the add-only lint of its
 * migrations, its own `test` command, and its Postgres store on the test DB (DATABASE_URL; skipped
 * without it) over migrations/0001_dataforseo.sql.
 */

const DIR = join(import.meta.dirname, 'dataforseo')
const yamlText = readFileSync(join(DIR, 'module.yaml'), 'utf8')
const raw = load(yamlText, { schema: CORE_SCHEMA }) as Record<string, unknown> & { permissions: Record<string, unknown> }
/** The manifest as it would parse once permissions.network may name hosts (plan/progress.md, owner 2026-12-09). */
const withoutNetwork = (): ModuleManifestV1 => {
  const r = safeParseModuleManifest({ ...raw, permissions: { ...raw.permissions, network: [] } })
  if (!r.ok) throw new Error(`module.yaml has problems besides permissions.network: ${JSON.stringify(r.problems)}`)
  return r.manifest
}

describe('company module dataforseo', () => {
  it('module.yaml is a valid manifest (fails until permissions.network accepts host:port entries)', () => {
    const r = safeParseModuleManifestYaml(yamlText)
    expect(r.ok ? [] : r.problems).toEqual([])
  })

  it('module.yaml has no problem besides permissions.network', () => {
    expect(withoutNetwork().permissions.secrets).toEqual(['DATAFORSEO_LOGIN', 'DATAFORSEO_PASSWORD'])
    expect(raw.permissions.network).toEqual(['api.dataforseo.com:443'])
  })

  it('a first deploy needs an admin; an upgrade from the scaffold widens exactly secrets and the network', () => {
    const m = withoutNetwork()
    expect(wideningOf(null, m)).toEqual(['a first deploy'])
    const wider = { ...m, permissions: { ...m.permissions, network: ['api.dataforseo.com:443'] } }
    const bare = { ...m, permissions: { ...m.permissions, secrets: [], network: [] } }
    expect(wideningOf(bare, wider)).toEqual([
      'permissions.secrets: DATAFORSEO_LOGIN',
      'permissions.secrets: DATAFORSEO_PASSWORD',
      'permissions.network: api.dataforseo.com:443',
    ])
  })

  it("the hub's publish checks find nothing but permissions.network; its migrations pass the add-only lint", async () => {
    const { bytes, sha256 } = await bundleFromDirectory(DIR, new Date('2026-12-09T00:00:00Z'))
    // 1. bundle: it reads under the bundle contract (LICENSE and module.yaml in it) with the sha256 made.
    const read = readBundle(bytes)
    expect(read.sha256).toBe(sha256)
    const files = read.entries.filter((e): e is Extract<BundleEntry, { type: 'file' }> => e.type === 'file')
    expect(files.map((f) => f.path)).toEqual(expect.arrayContaining(['LICENSE', 'module.yaml']))
    // 2./3. manifest and licence: nothing but permissions.network (above); Apache-2.0.
    const m = withoutNetwork()
    expect(raw.license).toBe('Apache-2.0')
    // 4. core_api: satisfied by this core.
    expect(satisfiesCoreApi(m.requires['core-api'], CORE_API_VERSION)).toBe(true)
    // 5. uses: every item in the core's lock.
    const catalog = moduleHubCatalog()
    expect(manifestCatalogGaps(m, { tools: catalog.tools, events: catalog.events, slots: catalog.slots })).toEqual([])
    // 6. secrets: no credential, private key or operator key value in any file.
    expect(files.flatMap((f) => scanSecrets(new TextDecoder().decode(f.content)).map((x: { line: number; rule: string }) => `${f.path}:${x.line} ${x.rule}`))).toEqual([])

    const migrations = bundleMigrations('x-dataforseo', bytes)
    expect(migrations.map((m) => m.tag)).toEqual(['0001_dataforseo'])
    expect(lintMigrations({ entries: migrations, baselined: new Set(), dir: 'dataforseo/migrations' })).toEqual([])
  })

  it("the module's own tests pass (module.yaml test)", () => {
    const r = spawnSync('node', ['--experimental-strip-types', 'test.ts'], { cwd: DIR, encoding: 'utf8', timeout: 60_000 })
    expect(r.stdout + r.stderr).toMatch(/# fail 0/)
    expect(r.status).toBe(0)
  })
})

const url = process.env.DATABASE_URL?.trim()

describe.skipIf(!url)('company module dataforseo: the Postgres store on the test DB', () => {
  const admin = url ? postgres(url, { max: 1, onnotice: () => {} }) : null
  const schemas: string[] = []
  const dbs: ModuleDb[] = []
  afterAll(async () => {
    for (const db of dbs) await db.close()
    for (const s of schemas) await admin!.unsafe(`DROP SCHEMA ${s} CASCADE`)
    await admin?.end()
  })

  it('keeps the store contract over migrations/0001_dataforseo.sql', async () => {
    const migration = readFileSync(join(DIR, 'migrations', '0001_dataforseo.sql'), 'utf8')
    const contract = storeContract(async () => {
      const schema = `dfs_spec_${randomBytes(6).toString('hex')}`
      schemas.push(schema)
      await admin!.unsafe(`CREATE SCHEMA ${schema}; SET search_path TO ${schema}; ${migration}; RESET search_path`)
      const db = await connectModuleDb(url!)
      dbs.push(db)
      await db.query(`SET search_path TO ${schema}`)
      return pgStore(db)
    })
    await expect(contract).resolves.toBeUndefined()
  })
})
