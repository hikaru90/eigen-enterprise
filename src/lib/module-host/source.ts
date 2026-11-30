import type { OfficialToolContext } from './loader'
import type { ModuleManifest } from '$lib/kernel/modules'
import type { ToolDescriptor } from '$lib/kernel/types'
import { registerModuleTools } from '$lib/kernel/wiring'
import { seedSystemModule } from './kernel-glue'

/**
 * Official modules from their SOURCE (`modules/<id>/official.ts`), registered into a kernel the way
 * the loader registers a bundle: the manifest (registerOfficialModule), its tools (removable,
 * gated by the manifest's approvalGated), then system seeding. For specs and the core-api contract
 * snapshot only (vite transforms `import.meta.glob`); the running app loads built bundles at boot
 * (boot.ts → loader.ts) and never imports module source.
 */
type OfficialSource = {
  default: { manifest: unknown; tools: (ctx: unknown) => unknown[] | Promise<unknown[]> }
}

const SOURCES = import.meta.glob<OfficialSource>('../../../modules/*/official.ts')

/** The ids of the official modules under modules/ (each has a release.json and an official.ts). */
export function officialSourceIds(): string[] {
  return Object.keys(SOURCES)
    .map((p) => p.split('/').at(-2) as string)
    .sort()
}

/** Every official module's manifest, from source (by id). */
export async function officialManifestsFromSource(): Promise<ModuleManifest[]> {
  const out: ModuleManifest[] = []
  for (const [, load] of Object.entries(SOURCES).sort(([a], [b]) => a.localeCompare(b)))
    out.push((await load()).default.manifest as ModuleManifest)
  return out
}

/** Registers every official module's source into `kernel`; returns their ids. */
export async function registerOfficialModulesFromSource(
  kernel: OfficialToolContext,
): Promise<string[]> {
  const ids: string[] = []
  for (const [path, load] of Object.entries(SOURCES).sort(([a], [b]) => a.localeCompare(b))) {
    const { default: definition } = await load()
    const manifest = definition.manifest as ModuleManifest
    kernel.modules.registerOfficialModule(manifest)
    const tools = (await definition.tools(kernel)) as ToolDescriptor[]
    registerModuleTools(kernel.registry, kernel.modules, tools, { removable: true })
    await seedSystemModule(kernel, manifest)
    ids.push(manifest.id)
    if (!path.endsWith(`/${manifest.id}/official.ts`))
      throw new Error(
        `${path}: its manifest says id ${manifest.id}; the folder must carry the module id`,
      )
  }
  return ids
}
