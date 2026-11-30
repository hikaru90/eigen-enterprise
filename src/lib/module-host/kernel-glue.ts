import type { OfficialToolContext } from './context'
import type { ModuleManifest } from '$lib/kernel/modules'

/**
 * What the compiled-in module wiring (modules/index.ts) does for a core module, done for a module
 * the loader adds at runtime, from data on its manifest (plan/phase-module-releases.md step 3):
 *
 * - `approvalGated`: its tools wait on the approval mode like APPROVAL_REQUIRED_TOOLS
 *   (registerModuleTools reads the manifest, so nothing here);
 * - `system`: switched on once by itself like SYSTEM_MODULE_IDS (ensureSystemModulesActive): a
 *   module with no activation record yet is switched on; one the owner switched off stays off.
 */
export async function seedSystemModule(
  kernel: Pick<OfficialToolContext, 'activations'>,
  manifest: ModuleManifest,
): Promise<void> {
  if (manifest.system !== true) return
  if (manifest.internal === true) {
    // ensureSystemModulesActive switches a core (internal) system module back on at every boot;
    // no official module is internal yet, so that rule has no runtime twin. Refuse it loudly.
    throw new Error(
      `module ${manifest.id}: an internal system module cannot be an official module (it would never be switched back on)`,
    )
  }
  const recorded = await kernel.activations.list()
  if (!recorded.has(manifest.id)) await kernel.activations.set(manifest.id, true)
}
