import { existsSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { ModuleManifest } from '$lib/kernel/modules'
import type { ToolDescriptor } from '$lib/kernel/types'
import { registerModuleTools } from '$lib/kernel/wiring'
import { officialModuleContext, type OfficialToolContext } from './context'
import { seedSystemModule } from './kernel-glue'
import { officialSdkServices } from './official-sdk'
import { providePort } from './ports'

/**
 * Official modules from their SOURCE (`modules/<id>/official.ts`, every `modules/<id>` with a
 * release.json), registered into a kernel the way the loader registers a bundle: the manifest
 * (registerOfficialModule), its tools (removable, gated by the manifest's approvalGated), its
 * ports (§11), then system seeding; `start` is not called (no background work in these processes). For the processes that run from the repository: specs, the core-api contract
 * snapshot and the `npm run ee` CLI (tsx). The running app loads built bundles at boot
 * (boot.ts → loader.ts) and never imports module source.
 */
type OfficialSource = {
  default: {
    manifest: unknown
    tools: (ctx: unknown) => unknown[] | Promise<unknown[]>
    ports?: (ctx: unknown) => Record<string, unknown> | Promise<Record<string, unknown>>
  }
}

const MODULES_DIR = resolve(import.meta.dirname, '../../../modules')

/** The ids of the official modules under modules/ (each has a release.json and an official.ts). */
export function officialSourceIds(): string[] {
  return readdirSync(MODULES_DIR)
    .filter((id) => existsSync(join(MODULES_DIR, id, 'release.json')))
    .map((id) => {
      if (!existsSync(join(MODULES_DIR, id, 'official.ts')))
        throw new Error(`modules/${id} has a release.json but no official.ts`)
      return id
    })
    .sort()
}

async function loadSource(id: string): Promise<OfficialSource['default']> {
  const url = pathToFileURL(join(MODULES_DIR, id, 'official.ts')).href
  const mod = (await import(/* @vite-ignore */ url)) as Partial<OfficialSource>
  if (!mod.default || typeof mod.default.tools !== 'function')
    throw new Error(`modules/${id}/official.ts: default export must be { manifest, tools(ctx) }`)
  return mod.default
}

/** Every official module's manifest, from source. */
export async function officialManifestsFromSource(): Promise<ModuleManifest[]> {
  const out: ModuleManifest[] = []
  for (const id of officialSourceIds()) out.push((await loadSource(id)).manifest as ModuleManifest)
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
    if (!officialSourceIds().includes(id)) throw new Error(`No official module ${id} in modules/`)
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
 */
export async function registerOfficialModulesFromSource(
  kernel: OfficialToolContext,
): Promise<string[]> {
  const ids: string[] = []
  // The context the loader gives a bundle (§11), but no module database: from source there is
  // none (plan/phase-module-tables.md), and a tool that needs its tables says so when called.
  const base = officialModuleContext(kernel)
  for (const id of officialSourceIds()) {
    if (kernel.modules.get(id)) continue
    const db = () => {
      throw new Error(
        `module ${id} is registered from source here, which has no module database; its tables are reachable in the running app`,
      )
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
