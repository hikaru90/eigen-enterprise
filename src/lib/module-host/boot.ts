import type postgres from 'postgres'
import { existsSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { createModuleLoader, readModuleJson, type ModuleLoader, type OfficialToolContext } from './loader'
import { isContractMigration, readModuleMigrations } from './migrations'
import { getLoadedModule, listLoadedModules } from './mount-table'
import {
  availableVersions,
  bundleDir,
  defaultDistRoot,
  officialModuleStore,
  readDistribution,
  type OfficialModuleStore,
} from './store'

/**
 * The official modules of the running app (plan/phase-module-releases.md §9): boot loads each
 * module's recorded version (else its DISTRIBUTION version); install and rollback swap a version
 * in while the app runs and record it. One instance per process (startOfficialModules).
 */

export type ModuleReleaseStatus = {
  modules: {
    id: string
    loaded: { version: string; mounts: { prefix: string; kind: 'page' | 'api' }[] } | null
    recorded: { version: string; previousVersion: string | null; installedAt: string; installedBy: string | null } | null
    distribution: string | null
    available: string[]
  }[]
}

export type OfficialModuleHost = {
  loader: ModuleLoader
  status(): Promise<ModuleReleaseStatus>
  install(id: string, version: string, by: string | null): Promise<{ id: string; version: string; previousVersion: string | null }>
  rollback(id: string, by: string | null): Promise<{ id: string; version: string; previousVersion: string }>
  /** Loads every module at boot; a module that fails is logged loudly and the others keep loading. */
  loadAll(): Promise<{ loaded: string[]; failed: { id: string; error: string }[] }>
}

export function createOfficialModuleHost(deps: {
  kernel: OfficialToolContext
  sql: postgres.Sql
  root?: string
  log?: (line: string) => void
  logError?: (line: string, err?: unknown) => void
}): OfficialModuleHost {
  const root = deps.root ?? defaultDistRoot()
  const log = deps.log ?? console.info
  const logError = deps.logError ?? ((line, err) => console.error(line, err))
  const store: OfficialModuleStore = officialModuleStore(deps.sql)
  const loader = createModuleLoader({ kernel: deps.kernel, sql: deps.sql, log })

  const requireBundle = (id: string, version: string): string => {
    const dir = bundleDir(root, id, version)
    if (!existsSync(dir)) throw new Error(`module ${id} ${version} has no bundle at ${dir}`)
    return dir
  }

  return {
    loader,
    async status() {
      const dist = (await readDistribution(root)) ?? {}
      const records = await store.list()
      const onDisk = existsSync(root)
        ? (await readdir(root, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name)
        : []
      const ids = new Set([...Object.keys(dist), ...records.map((r) => r.id), ...listLoadedModules().map((m) => m.id), ...onDisk])
      const modules: ModuleReleaseStatus['modules'] = []
      for (const id of [...ids].sort()) {
        const m = getLoadedModule(id)
        const r = records.find((x) => x.id === id)
        modules.push({
          id,
          loaded: m ? { version: m.version, mounts: m.json.mounts.map((x) => ({ prefix: x.prefix, kind: x.kind })) } : null,
          recorded: r
            ? { version: r.version, previousVersion: r.previousVersion, installedAt: r.installedAt.toISOString(), installedBy: r.installedBy }
            : null,
          distribution: dist[id] ?? null,
          available: await availableVersions(root, id),
        })
      }
      return { modules }
    },
    async install(id, version, by) {
      const dir = requireBundle(id, version)
      const before = getLoadedModule(id)?.version ?? (await store.get(id))?.version ?? null
      await loader.loadVersion(dir)
      const previousVersion = before === version ? ((await store.get(id))?.previousVersion ?? null) : before
      await store.record({ id, version, previousVersion, installedBy: by })
      return { id, version, previousVersion }
    },
    async rollback(id, by) {
      const rec = await store.get(id)
      const current = getLoadedModule(id)
      if (!rec?.previousVersion)
        throw new Error(`module ${id} has no recorded previous version to roll back to (install one first with kernel.module_release_install)`)
      if (!current) throw new Error(`module ${id} is not loaded, so there is nothing to roll back`)
      const target = rec.previousVersion
      const targetDir = requireBundle(id, target)
      const targetJson = await readModuleJson(targetDir)
      const newer = current.json.migrations.filter((t) => !targetJson.migrations.includes(t))
      for (const m of await readModuleMigrations(current.dir, newer))
        if (isContractMigration(m.sql))
          throw new Error(
            `module ${id} cannot roll back from ${current.version} to ${target}: migration ${m.tag}, applied after ${target}, is -- ee:contract (it removed or changed what ${target} reads)`,
          )
      await loader.loadVersion(targetDir)
      await store.record({ id, version: target, previousVersion: current.version, installedBy: by })
      return { id, version: target, previousVersion: current.version }
    },
    async loadAll() {
      const dist = await readDistribution(root)
      if (dist === null) log(`[modules] no official modules: ${root} does not exist`)
      const records = await store.list()
      const want = new Map<string, string>(Object.entries(dist ?? {}))
      for (const r of records) want.set(r.id, r.version)
      const loaded: string[] = []
      const failed: { id: string; error: string }[] = []
      for (const [id, version] of [...want].sort(([a], [b]) => a.localeCompare(b))) {
        try {
          await loader.loadVersion(requireBundle(id, version))
          loaded.push(id)
        } catch (err) {
          const error = err instanceof Error ? err.message : String(err)
          logError(`[modules] official module ${id} ${version} did NOT load: ${error}`, err)
          failed.push({ id, error })
        }
      }
      return { loaded, failed }
    },
  }
}

let host: OfficialModuleHost | null = null

/**
 * Boot: creates the process's host and loads every official module (never throws for one
 * module). A re-composed boot (a fresh kernel) gets a fresh host bound to that kernel.
 */
export async function startOfficialModules(deps: Parameters<typeof createOfficialModuleHost>[0]): Promise<OfficialModuleHost> {
  host = createOfficialModuleHost(deps)
  await host.loadAll()
  return host
}

/** The process's host (the kernel.module_release_* tools); loud when boot never started it. */
export function officialModuleHost(): OfficialModuleHost {
  if (!host) throw new Error('the official-module loader is not started in this process (boot did not run startOfficialModules)')
  return host
}
