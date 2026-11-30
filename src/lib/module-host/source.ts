import type { OfficialToolContext } from './loader'
import { existsSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { ModuleManifest } from '$lib/kernel/modules'
import type { ToolDescriptor } from '$lib/kernel/types'
import { registerModuleTools } from '$lib/kernel/wiring'
import { seedSystemModule } from './kernel-glue'

/**
 * Official modules from their SOURCE (`modules/<id>/official.ts`, every `modules/<id>` with a
 * release.json), registered into a kernel the way the loader registers a bundle: the manifest
 * (registerOfficialModule), its tools (removable, gated by the manifest's approvalGated), then
 * system seeding. For the processes that run from the repository: specs, the core-api contract
 * snapshot and the `npm run ee` CLI (tsx). The running app loads built bundles at boot
 * (boot.ts → loader.ts) and never imports module source.
 */
type OfficialSource = {
  default: { manifest: unknown; tools: (ctx: unknown) => unknown[] | Promise<unknown[]> }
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
 * Registers every official module's source into `kernel` (one already registered there is left as
 * it is, so a process-wide kernel can be passed twice); returns the ids registered now.
 */
export async function registerOfficialModulesFromSource(
  kernel: OfficialToolContext,
): Promise<string[]> {
  const ids: string[] = []
  for (const id of officialSourceIds()) {
    if (kernel.modules.get(id)) continue
    const definition = await loadSource(id)
    const manifest = definition.manifest as ModuleManifest
    if (manifest.id !== id)
      throw new Error(
        `modules/${id}/official.ts: its manifest says id ${manifest.id}; the folder must carry the module id`,
      )
    kernel.modules.registerOfficialModule(manifest)
    const tools = (await definition.tools(kernel)) as ToolDescriptor[]
    registerModuleTools(kernel.registry, kernel.modules, tools, { removable: true })
    await seedSystemModule(kernel, manifest)
    ids.push(id)
  }
  return ids
}
