import { moduleHref, PLUGIN_ROUTES } from '$lib/plugins/routes'
import type { WhereReport } from '$lib/presence/where'

/**
 * Where an AI co-worker is working (owner 2026-12-21: "show AI coworkers also"): every tool call it
 * is allowed to make (KernelRegistryOptions.onCoworkerCall) beats its presence as one more client,
 * placed in the tool's module — the sidebar entry of that module, at the module's page. Structure
 * only: the module the registry says owns the tool, nothing read from the call. A co-worker that
 * stops calling tools leaves the place when presence's sweep finds the beat old (OFFLINE_AFTER_MS).
 */

/** The co-worker's one "client": its runs, wherever they run. */
export const COWORKER_CLIENT_ID = 'coworker-run'

export function coworkerWhereOf(module: string): WhereReport {
  return { area: module, path: PLUGIN_ROUTES[module]?.page ?? moduleHref(module), item: null }
}

/** Never waits and never throws into the tool call: a failed beat is logged. */
export function coworkerAtWork(coworkerId: string, module: string): void {
  void (async () => {
    const { presence } = await import('./index')
    ;(await presence()).heartbeat(coworkerId, COWORKER_CLIENT_ID, 'active', coworkerWhereOf(module))
  })().catch((err: unknown) => console.error('[presence] placing an AI co-worker at work failed', err))
}
