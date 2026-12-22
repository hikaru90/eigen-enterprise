import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { manifestSchema } from '$lib/kernel/manifest-schema'
import type { ModuleManifest } from '$lib/kernel/modules'
import type { ToolDescriptor } from '$lib/kernel/types'
import { registerModuleTools } from '$lib/kernel/wiring'
import { CORE_API_VERSION } from '../../../contracts/core-api-version'
import { satisfiesCoreApi } from '../../../contracts/module-manifest'
import {
  bundleHostSurface,
  HOST_SURFACE_GLOBAL,
  UI_KIT_GLOBAL,
  OFFICIAL_MODULE_JSON,
  OFFICIAL_MODULE_SERVER,
  officialModuleJson,
  type HostSurface,
  type OfficialModuleDefinition,
  type OfficialModuleJson,
} from '../../../contracts/official-module'
import type { ModuleDatabases } from '$lib/server/module-db'
import {
  officialModuleContext,
  type OfficialModuleContext,
  type OfficialToolContext,
} from './context'
import { seedSystemModule } from './kernel-glue'
import { inModuleLifecycle } from './lifecycle-queue'
import { clearMemberLifecycle, setMemberLifecycle } from './member-lifecycle'
import { applyModuleMigrations, readModuleMigrations } from './migrations'
import { officialSdkServices } from './official-sdk'
import { removeLoadedModule, setLoadedModule, type LoadedModule } from './mount-table'
import { checkPublicSurface } from './public'
import { providePort, withdrawPorts } from './ports'
import {
  checkSubscriptions,
  clearModuleSubscriptions,
  setModuleSubscriptions,
  type OfficialEventHandler,
} from './subscriptions'
import { checkUiKit, importServerUiKit } from './ui-kit'
import { HOST_SURFACE, HOST_SURFACE_COMPATIBLE, HOST_SURFACE_SHA256 } from './surface.generated'

/**
 * The official-module loader (plan/phase-module-releases.md §9): adds a module bundle to the
 * RUNNING core and swaps it for another version, with no restart.
 *
 * loadVersion(dir):
 *   1. read + check module.json (format, coreApi against this core, the host surface hash unless the
 *      bundle is on the SDK only; the UI kit it takes from this core, ui-kit.ts);
 *   2. provision its own schema + login role (mod_<id>, src/lib/server/module-db.ts) with the
 *      app's owner connection and run its pending migrations AS that role, into that schema;
 *   3. import server.mjs natively, check its manifest and its event subscriptions (every type in
 *      the kernel event catalog, subscriptions.ts) and build its tools;
 *   4. SWAP: stop() the old version → unregister its tools and manifest → register the new
 *      manifest and tools → put it in the mount table → start() it.
 * Anything failing in 1–3 leaves the old version fully in place. A failure in 4 puts the old
 * version back (manifest, tools, mount, start) and rethrows. The new version's migrations stay
 * applied either way: they only add (expand/contract), so the old version runs on them.
 *
 * Loads wait for each other (lifecycle-queue.ts): one load, swap, install or rollback at a time,
 * kernel-wide, each running against the state the one before left.
 */

export type { OfficialToolContext } from './context'

export type ModuleLoader = {
  loadVersion(dir: string): Promise<LoadedModule>
  /** The tools the loaded version of `id` registered. */
  loadedTools(id: string): ToolDescriptor[]
  /**
   * Stops every module this loader runs and takes it out of the kernel, the port registry and the
   * mount table: a re-composed boot (boot.ts startOfficialModules) does this to the previous one
   * before it loads the modules again. Every module is taken out; a stop() that throws fails it loud.
   */
  stopAll(): Promise<void>
}

type Live = {
  module: LoadedModule
  manifest: ModuleManifest
  tools: ToolDescriptor[]
  /** The ports it provides (§11), `{ '<id>.<name>': impl }`. */
  ports: Record<string, unknown>
  /** The context its tools, ports and start got (its own `db`). */
  ctx: OfficialModuleContext
  /** Its event subscriptions by kernel event type (subscriptions.ts), checked against the catalog. */
  subscriptions: Record<string, OfficialEventHandler>
}

/**
 * Import of the bundle's server.mjs from disk. `@vite-ignore` keeps the bundler away from it: in
 * the built app (adapter-node) a non-literal `import(url)` stays Node's own native ESM import, so
 * the bundle is never part of the core's build graph. A `new Function('u', 'return import(u)')`
 * would bypass Vite too, but it fails under vitest, whose module runner evaluates code in a vm
 * context with no dynamic-import callback (ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING); there, this
 * import goes through vitest's runner, which imports the bundle's bare specifiers (zod) from the
 * same node_modules as the core. Each bundle path is its own URL, so every version is a fresh
 * module instance and re-loading a version reuses its first instance (per host surface, below).
 */
const nativeImport = (url: string): Promise<{ default?: unknown }> => import(/* @vite-ignore */ url)

/**
 * A bundle takes the core functions it calls from the host surface when it is evaluated, and the
 * process keeps one evaluation per URL. In dev, Vite's SSR full reload (any watched file that the
 * server graph cannot hot-update, e.g. a second dev server's SvelteKit sync rewriting
 * .svelte-kit/generated) evaluates the whole core again: a fresh tick registry, mount table, port
 * registry, host surface. The process and its import cache stay, so a bundle evaluated against the
 * previous core would keep registering into that one. Hence one instance of a bundle per host
 * surface: its URL carries the surface's token (a single token for the life of a production process).
 */
const SURFACE_INSTANCES = Symbol.for('eigen.host-surface-instances')
type SurfaceInstances = { next: number; tokens: WeakMap<HostSurface, string> }

function surfaceToken(): string {
  const g = globalThis as unknown as Record<symbol, SurfaceInstances | HostSurface | undefined>
  const reg = (g[SURFACE_INSTANCES] ??= { next: 1, tokens: new WeakMap() }) as SurfaceInstances
  let token = reg.tokens.get(HOST_SURFACE)
  if (!token) {
    token = String(reg.next++)
    reg.tokens.set(HOST_SURFACE, token)
  }
  // The bundle reads the surface while it evaluates: the one of the core that imports it.
  g[HOST_SURFACE_GLOBAL] = HOST_SURFACE
  return token
}

/** Imports a bundle's server.mjs with this core's host surface and, when it takes it, UI kit in place. */
async function importBundle(json: OfficialModuleJson, serverUrl: string, uiKitRoot?: string) {
  const token = surfaceToken()
  if (json.uiKit)
    (globalThis as Record<symbol, unknown>)[UI_KIT_GLOBAL] = await importServerUiKit(token, uiKitRoot)
  return nativeImport(`${serverUrl}?surface=${token}`)
}

/** What the loader needs of the modules' databases (src/lib/server/module-db.ts). */
export type ModuleDatabaseAccess = Pick<ModuleDatabases, 'provision' | 'sql' | 'closePool'>

export function createModuleLoader(deps: {
  kernel: OfficialToolContext
  /** The modules' schemas and roles (provisioned with the app's owner connection). */
  databases: ModuleDatabaseAccess
  /** The dist root whose `_ui-kit/` the modules run on; default the app's own modules-dist/. */
  uiKitRoot?: string
  log?: (line: string) => void
}): ModuleLoader {
  const { kernel, databases } = deps
  const log = deps.log ?? console.info
  const live = new Map<string, Live>()
  // The kernel part of every module's context (§11); each module adds its own `db`.
  const base = officialModuleContext(kernel)

  return {
    loadedTools: (id) => [...(live.get(id)?.tools ?? [])],
    loadVersion: (rawDir) => inModuleLifecycle(`load ${rawDir}`, () => swapIn(rawDir)),
    stopAll: () => inModuleLifecycle('stop all', stopAll),
  }

  async function stopAll(): Promise<void> {
    const all = [...live.values()].reverse()
    const failed: string[] = []
    // Every module stops before any is taken out, so a consumer lets go of a port (its watchers)
    // before the port's provider withdraws it.
    for (const v of all)
      try {
        await v.module.definition.stop?.()
      } catch (err) {
        failed.push(`module ${v.module.id} ${v.module.version}: ${(err as Error).message}`)
      }
    for (const v of all) {
      live.delete(v.module.id)
      unmount(v)
      removeLoadedModule(v.module.id)
      await databases.closePool(v.module.id)
      log(`[modules] ${v.module.id} ${v.module.version} stopped`)
    }
    if (failed.length > 0)
      throw new Error(`stopping the official modules failed: ${failed.join('; ')}`)
  }

  async function swapIn(rawDir: string): Promise<LoadedModule> {
    const dir = resolve(rawDir)
    // ── 1. module.json ───────────────────────────────────────────────────────────────
    const json = await readModuleJson(dir)
    if (!satisfiesCoreApi(json.coreApi, CORE_API_VERSION))
      throw new Error(
        `module ${json.id} ${json.version} needs core-api ${json.coreApi}, but this core is ${CORE_API_VERSION}; it was not loaded`,
      )
    // A bundle on the SDK only (usesHostSurface: false) is checked by its coreApi range alone;
    // one that reads the host surface must have been built against this one or an earlier one this
    // core still offers in full (HOST_SURFACE_COMPATIBLE, checked by scripts/module-build/surface.mjs).
    const surface = bundleHostSurface(json)
    if (surface !== null && surface !== HOST_SURFACE_SHA256 && !HOST_SURFACE_COMPATIBLE.includes(surface))
      throw new Error(
        `module ${json.id} ${json.version} was built against host surface ${surface.slice(0, 12)}…, but this core offers ${HOST_SURFACE_SHA256.slice(0, 12)}…; rebuild the module against this core. It was not loaded`,
      )
    checkUiKit(json, deps.uiKitRoot)
    // ── 2. its schema, its role, its migrations ──────────────────────────────────────
    const db = await databases.provision(json.id)
    const migrations = await readModuleMigrations(dir, json.migrations)
    await applyModuleMigrations({
      sql: databases.sql(db),
      moduleId: json.id,
      schema: db.name,
      migrations,
      dir: `modules/${json.id}/migrations`,
      log,
    })
    const moduleDb = () => databases.sql(db)
    const ctx: OfficialModuleContext = { ...base, db: moduleDb, ...officialSdkServices(json.id, kernel, moduleDb) }

    // ── 3. server.mjs, manifest, tools ───────────────────────────────────────────────
    const serverUrl = pathToFileURL(join(dir, OFFICIAL_MODULE_SERVER)).href
    let imported: { default?: unknown }
    try {
      imported = await importBundle(json, serverUrl, deps.uiKitRoot)
    } catch (err) {
      throw new Error(
        `module ${json.id} ${json.version}: ${OFFICIAL_MODULE_SERVER} could not be imported: ${(err as Error).message}`,
        { cause: err },
      )
    }
    const definition = checkDefinition(json, imported.default)
    // Every subscribed type must be in the kernel event catalog: an unknown one refuses the version.
    const subscriptions = checkSubscriptions(
      `module ${json.id} ${json.version}: the default export of ${OFFICIAL_MODULE_SERVER}`,
      definition.events,
    )
    const parsedManifest = manifestSchema.safeParse(definition.manifest)
    if (!parsedManifest.success) {
      const issue = parsedManifest.error.issues[0]
      throw new Error(
        `module ${json.id} ${json.version}: its manifest is invalid at ${issue.path.join('.')}: ${issue.message}`,
      )
    }
    const manifest = definition.manifest as ModuleManifest
    if (manifest.id !== json.id)
      throw new Error(
        `module ${json.id} ${json.version}: its manifest says id ${manifest.id}, module.json says ${json.id}; they must be equal`,
      )
    const tools = (await definition.tools(ctx)) as ToolDescriptor[]
    if (!Array.isArray(tools))
      throw new Error(`module ${json.id} ${json.version}: tools(ctx) did not return an array`)
    const names = new Set(tools.map((t) => t.name))
    const unlisted = manifest.tools.filter((n) => !names.has(n))
    if (unlisted.length > 0)
      throw new Error(
        `module ${json.id} ${json.version}: its manifest lists tools it does not provide: ${unlisted.join(', ')}`,
      )
    for (const t of tools)
      if (t.module !== json.id)
        throw new Error(
          `module ${json.id} ${json.version}: tool ${t.name} says it belongs to module ${t.module}`,
        )

    const ports = (await definition.ports?.(ctx)) ?? {}
    checkPortsAndEmbeds(json, definition, ports)
    const publicSurface = checkPublicSurface(json, await definition.publicSurface?.(ctx))

    const next: Live = {
      module: { id: json.id, version: json.version, json, dir, definition, publicSurface },
      manifest,
      tools,
      ports,
      ctx,
      subscriptions,
    }
    const old = live.get(json.id) ?? null
    if (!old && kernel.modules.get(json.id))
      throw new Error(
        `module ${json.id} is already a core module of this app; an official bundle cannot replace it`,
      )

    // ── 4. swap ──────────────────────────────────────────────────────────────────────
    if (old) {
      try {
        await old.module.definition.stop?.()
      } catch (err) {
        throw new Error(
          `module ${json.id}: stopping version ${old.module.version} failed, so ${json.version} was not swapped in: ${(err as Error).message}`,
          { cause: err },
        )
      }
    }
    let step = 'unregister the old version'
    try {
      if (old) unmount(old)
      step = 'register the new manifest and tools'
      mount(next)
      step = 'put it in the mount table'
      setLoadedModule(next.module)
      step = 'switch it on (a system module)'
      await seedSystemModule(kernel, manifest)
      step = 'start it'
      live.set(json.id, next)
      await definition.start?.(ctx)
    } catch (err) {
      live.delete(json.id)
      const why = `module ${json.id} ${json.version} could not be swapped in (at "${step}"): ${(err as Error).message}`
      try {
        try {
          await next.module.definition.stop?.()
        } catch {
          // The new version is being thrown away; its stop failing changes nothing we restore.
        }
        if (kernel.modules.isOfficialModule(json.id)) unmount(next)
        removeLoadedModule(json.id)
        if (old) {
          mount(old)
          setLoadedModule(old.module)
          live.set(json.id, old)
          await old.module.definition.start?.(old.ctx)
        }
      } catch (restoreErr) {
        throw new Error(
          `${why}; putting ${old ? `version ${old.module.version}` : 'nothing'} back failed too, so module ${json.id} is not running: ${(restoreErr as Error).message}`,
          { cause: restoreErr },
        )
      }
      throw new Error(
        `${why}; ${old ? `version ${old.module.version} runs again` : 'nothing was loaded'}`,
        { cause: err },
      )
    }
    log(`[modules] ${json.id} ${json.version} loaded${old ? ` (was ${old.module.version})` : ''}`)
    return next.module
  }

  function mount(v: Live): void {
    kernel.modules.registerOfficialModule(v.manifest)
    try {
      registerModuleTools(kernel.registry, kernel.modules, v.tools, { removable: true })
      for (const [name, impl] of Object.entries(v.ports)) providePort(name, impl, v.module.id)
      setMemberLifecycle(v.module.id, v.module.definition.lifecycle, v.ctx)
      setModuleSubscriptions(v.module.id, v.module.version, v.subscriptions, v.ctx)
    } catch (err) {
      clearModuleSubscriptions(v.module.id)
      clearMemberLifecycle(v.module.id)
      withdrawPorts(v.module.id)
      for (const t of v.tools)
        if (kernel.registry.get(t.name)?.module === v.module.id) kernel.registry.unregister(t.name)
      kernel.modules.unregisterOfficialModule(v.module.id)
      throw err
    }
  }

  function unmount(v: Live): void {
    clearModuleSubscriptions(v.module.id)
    clearMemberLifecycle(v.module.id)
    withdrawPorts(v.module.id)
    for (const t of v.tools) if (kernel.registry.get(t.name)) kernel.registry.unregister(t.name)
    kernel.modules.unregisterOfficialModule(v.module.id)
  }
}

/** §11: `ports(ctx)` gives exactly module.json's ports, `embeds` exactly its embeds. */
function checkPortsAndEmbeds(
  json: OfficialModuleJson,
  definition: OfficialModuleDefinition,
  ports: unknown,
): void {
  const where = `module ${json.id} ${json.version}`
  if (typeof ports !== 'object' || ports === null || Array.isArray(ports))
    throw new Error(`${where}: ports(ctx) did not return an object of port implementations`)
  const same = (a: string[], b: string[]) => [...a].sort().join(',') === [...b].sort().join(',')
  const given = Object.keys(ports)
  if (!same(given, json.ports ?? []))
    throw new Error(
      `${where}: ports(ctx) provides [${given.sort().join(', ')}], module.json lists [${(json.ports ?? []).join(', ')}]; they must be equal`,
    )
  const embeds = (definition.embeds ?? []).map((e) => e.name)
  if (!same(embeds, json.embeds ?? []))
    throw new Error(
      `${where}: its server entry has embeds [${embeds.sort().join(', ')}], module.json lists [${(json.embeds ?? []).join(', ')}]; they must be equal`,
    )
}

export async function readModuleJson(dir: string): Promise<OfficialModuleJson> {
  const path = join(dir, OFFICIAL_MODULE_JSON)
  let raw: unknown
  try {
    raw = JSON.parse(await readFile(path, 'utf8'))
  } catch (err) {
    throw new Error(`${path} cannot be read as JSON: ${(err as Error).message}`, { cause: err })
  }
  const parsed = officialModuleJson.safeParse(raw)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    throw new Error(
      `${path} is not a valid official-module description at ${issue.path.join('.') || '(root)'}: ${issue.message}`,
    )
  }
  return parsed.data
}

function checkDefinition(json: OfficialModuleJson, value: unknown): OfficialModuleDefinition {
  const where = `module ${json.id} ${json.version}: the default export of ${OFFICIAL_MODULE_SERVER}`
  if (typeof value !== 'object' || value === null) throw new Error(`${where} is not an object`)
  const d = value as Partial<OfficialModuleDefinition>
  if (typeof d.tools !== 'function') throw new Error(`${where} has no tools(ctx) function`)
  if (!Array.isArray(d.routes)) throw new Error(`${where} has no routes array`)
  if (d.ports !== undefined && typeof d.ports !== 'function')
    throw new Error(`${where} has ports that is not a function`)
  if (d.embeds !== undefined && !Array.isArray(d.embeds))
    throw new Error(`${where} has embeds that is not an array`)
  if (d.start !== undefined && typeof d.start !== 'function')
    throw new Error(`${where} has a start that is not a function`)
  if (d.stop !== undefined && typeof d.stop !== 'function')
    throw new Error(`${where} has a stop that is not a function`)
  return d as OfficialModuleDefinition
}
