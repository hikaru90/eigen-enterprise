import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { ModuleManifest } from '$lib/kernel/modules'
import type { ToolDescriptor } from '$lib/kernel/types'
import { registerModuleTools } from '$lib/kernel/wiring'
import { MODULES_DIR, officialModuleIds } from '../../../scripts/module-build/official-modules.mjs'
import { HOST_SURFACE_GLOBAL, UI_KIT_GLOBAL, type OfficialModuleJson } from '../../../contracts/official-module'
import { lockedBundleDir, readModulesLock } from '../../../scripts/modules-lock-file.mjs'
import { officialModuleContext, type OfficialToolContext } from './context'
import { seedSystemModule } from './kernel-glue'
import type { ModuleDatabases } from '$lib/server/module-db'
import { applyModuleMigrations, readModuleMigrations } from './migrations'
import { officialSdkServices } from './official-sdk'
import { providePort } from './ports'
import { checkUiKit, importServerUiKit } from './ui-kit'

/**
 * Official modules from their SOURCE (`modules/<id>/official.ts`, every `modules/<id>` with a
 * release.json), registered into a kernel the way the loader registers a bundle: the manifest
 * (registerOfficialModule), its tools (removable, gated by the manifest's approvalGated), its
 * ports (§11), then system seeding; `start` is not called (no background work in these processes). For the processes that run from the repository: specs, the core-api contract
 * snapshot and the `npm run ee` CLI (tsx). The running app loads built bundles at boot
 * (boot.ts → loader.ts) and never imports module source.
 *
 * A module that left for its own repo (modules.lock.json, plan/phase-module-repos.md §3) has no
 * source here: these processes take its verified bundle instead (`server.mjs` of
 * `node scripts/modules-lock.mjs fetch --out .modules-locked`), the same definition the loader
 * imports at boot, on this core's UI kit (`node scripts/module-build/build.mjs --ui-kit`). Not fetched or
 * not built = a loud error naming the command, never a module silently missing.
 */
type OfficialSource = {
  default: {
    manifest: unknown
    tools: (ctx: unknown) => unknown[] | Promise<unknown[]>
    ports?: (ctx: unknown) => Record<string, unknown> | Promise<Record<string, unknown>>
  }
}

/**
 * The ids of the official modules under modules/ (each has a release.json and an official.ts), from
 * the one validated list (scripts/module-build/official-modules.mjs).
 */
export function officialSourceIds(): string[] {
  return officialModuleIds().map((id: string) => {
    if (!existsSync(join(MODULES_DIR, id, 'official.ts')))
      throw new Error(`modules/${id} has a release.json but no official.ts`)
    return id
  })
}

/** The modules pinned in modules.lock.json: registered here from their fetched bundles. */
export function lockedModuleIds(): string[] {
  return readModulesLock().map((e: { id: string }) => e.id)
}

/** Every official module these processes register: the source ones and the locked ones, sorted. */
export function officialModuleIdsForRepo(): string[] {
  const source = officialSourceIds()
  const locked = lockedModuleIds()
  const both = locked.filter((id) => source.includes(id))
  if (both.length)
    throw new Error(`modules.lock.json pins ${both.join(', ')}, which still have modules/<id>/: remove one`)
  return [...source, ...locked].sort()
}

/**
 * One official module's definition (its default export) as these processes take it: from
 * modules/<id>/official.ts, or from the fetched bundle of a module pinned in modules.lock.json.
 */
export async function loadOfficialDefinition(id: string): Promise<OfficialSource['default']> {
  return loadSource(id)
}

async function loadSource(id: string): Promise<OfficialSource['default']> {
  const entry = readModulesLock().find((e: { id: string }) => e.id === id)
  let url: string
  if (entry) {
    const dir = lockedBundleDir(entry)
    // A bundle built against the host surface (module.json usesHostSurface, checked by
    // modules-lock.mjs fetch) reads it while it evaluates, and so does the UI kit: set it as the loader does.
    const moduleJson = JSON.parse(readFileSync(join(dir, 'module.json'), 'utf8')) as OfficialModuleJson
    if (moduleJson.usesHostSurface !== false || moduleJson.uiKit) {
      const { HOST_SURFACE } = await import('./surface.generated')
      ;(globalThis as Record<symbol, unknown>)[HOST_SURFACE_GLOBAL] = HOST_SURFACE
    }
    // The UI kit is the kernel's (built by `build.mjs --ui-kit`); the bundle reads it the same way.
    if (moduleJson.uiKit) {
      checkUiKit(moduleJson)
      ;(globalThis as Record<symbol, unknown>)[UI_KIT_GLOBAL] = await importServerUiKit('source')
    }
    url = pathToFileURL(join(dir, 'server.mjs')).href
  } else url = pathToFileURL(join(MODULES_DIR, id, 'official.ts')).href
  const mod = (await import(/* @vite-ignore */ url)) as Partial<OfficialSource>
  if (!mod.default || typeof mod.default.tools !== 'function')
    throw new Error(`${url}: default export must be { manifest, tools(ctx) }`)
  return mod.default
}

/** Every official module's manifest, from source. */
export async function officialManifestsFromSource(): Promise<ModuleManifest[]> {
  const out: ModuleManifest[] = []
  for (const id of officialModuleIdsForRepo()) out.push((await loadSource(id)).manifest as ModuleManifest)
  return out
}

/**
 * Provides the ports of these official modules from source, as the loader does, with the context
 * the caller passes to their `ports(ctx)` — for a test that boots no kernel yet reaches another
 * module's port (a spec inside a module may not import another module's code: boundaries.spec rule 1).
 * Binding port activations stays the caller's.
 */
export async function provideOfficialPortsFromSource(ids: string[], ctx: unknown): Promise<string[]> {
  const provided: string[] = []
  for (const id of ids) {
    if (!officialModuleIdsForRepo().includes(id))
      throw new Error(`No official module ${id} in modules/ or modules.lock.json`)
    const definition = await loadSource(id)
    if (!definition.ports) throw new Error(`Official module ${id} provides no ports`)
    for (const [name, impl] of Object.entries(await definition.ports(ctx))) {
      providePort(name, impl, id)
      provided.push(name)
    }
  }
  return provided
}

/**
 * Registers every official module's source into `kernel` (one already registered there is left as
 * it is, so a process-wide kernel can be passed twice); returns the ids registered now.
 *
 * With `databases` (a process on a real database, like the brain eval), each locked module gets
 * its module database as the loader gives it: its schema and role provisioned, its bundle's
 * migrations applied, `ctx.db` that role's connection. Without it there is none
 * (plan/phase-module-tables.md), and a tool that needs its tables says so when called.
 */
export async function registerOfficialModulesFromSource(
  kernel: OfficialToolContext,
  opts: { databases?: Pick<ModuleDatabases, 'provision' | 'sql'> } = {},
): Promise<string[]> {
  const ids: string[] = []
  const base = officialModuleContext(kernel)
  const locked = new Map(readModulesLock().map((e: { id: string; version: string }) => [e.id, e]))
  for (const id of officialModuleIdsForRepo()) {
    if (kernel.modules.get(id)) continue
    const entry = locked.get(id)
    let db: () => ReturnType<ModuleDatabases['sql']>
    if (opts.databases && entry) {
      const { databases } = opts
      const dir = lockedBundleDir(entry)
      const declared = (JSON.parse(readFileSync(join(dir, 'module.json'), 'utf8')) as { migrations?: string[] }).migrations ?? []
      const provisioned = await databases.provision(id)
      await applyModuleMigrations({
        sql: databases.sql(provisioned),
        moduleId: id,
        schema: provisioned.name,
        migrations: await readModuleMigrations(dir, declared),
        dir: `modules/${id}/migrations`,
        log: () => {},
      })
      db = () => databases.sql(provisioned)
    } else {
      db = () => {
        throw new Error(
          `module ${id} is registered from source here, which has no module database; its tables are reachable in the running app`,
        )
      }
    }
    const ctx = { ...base, db, ...officialSdkServices(id, kernel, db) }
    const definition = await loadSource(id)
    const manifest = definition.manifest as ModuleManifest
    if (manifest.id !== id)
      throw new Error(
        `modules/${id}/official.ts: its manifest says id ${manifest.id}; the folder must carry the module id`,
      )
    kernel.modules.registerOfficialModule(manifest)
    const tools = (await definition.tools(ctx)) as ToolDescriptor[]
    registerModuleTools(kernel.registry, kernel.modules, tools, { removable: true })
    for (const [name, impl] of Object.entries((await definition.ports?.(ctx)) ?? {}))
      providePort(name, impl, id)
    await seedSystemModule(kernel, manifest)
    ids.push(id)
  }
  return ids
}
