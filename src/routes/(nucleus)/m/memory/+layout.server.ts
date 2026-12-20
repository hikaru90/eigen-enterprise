import type { LayoutServerLoad } from './$types'
import { error, redirect } from '@sveltejs/kit'
import { appKernel } from '$lib/server/boot'
import { refuseSwitchedOffPage } from '$lib/server/plugins/page-guard'
import { MEMORY_MODULE_ID } from '../../../../lib/core-modules/memory/manifest'

/**
 * The Memory module page (phase-cohesion §3): one page with Tasks, Projects,
 * Documents, Reminders and What the brain knows as sub-pages. Memory is a system module, so its
 * status comes from the same activation the kernel gates its tools on — the
 * header can never say "Not active" while the tools work.
 */
export const load: LayoutServerLoad = async (event) => {
  // Layout loads finish inside the request before this load may redirect (round 6 X3b).
  await event.parent()
  if (!event.locals.user) throw redirect(302, '/login')
  // A switched-off plugin's page: the switched-off page in the shell, before any of its data loads.
  refuseSwitchedOffPage(event.locals)
  const kernel = await appKernel()
  const manifest = kernel.modules.get(MEMORY_MODULE_ID)
  if (!manifest) throw error(404, 'No such module')
  const active = (await kernel.activations.get(MEMORY_MODULE_ID)) === true
  return {
    memory: { name: manifest.name, description: manifest.description ?? '', active },
  }
}
