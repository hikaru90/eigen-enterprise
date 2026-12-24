import type { ModuleListItem } from '../../../../lib/core-modules/company-modules/service'
import type { StoreListing } from '../../../../lib/core-modules/company-modules/store-types'
import { randomUUID } from 'node:crypto'
import { KernelError } from '$lib/kernel/errors'
import type { ToolContext } from '$lib/kernel/types'
import { appKernel } from '$lib/server/boot'
import { errorReport, genericSentence } from '$lib/server/errors/report'
import type { ErrorReport } from '$lib/errors/agent-report'

/**
 * What Settings → Modules reads about the modules that did not ship with eigenEnterprise: those on this
 * server (modules.list, modules.get, modules.network) and those in the store (modules.store_list), through
 * the kernel registry as the signed-in person. A read that fails is part of the answer, in its own words:
 * a server that cannot run such modules, or a store out of reach, leaves the rest of the page working.
 */

/** What the module's approved hosts let through and refused lately, or why that could not be read. */
export type ModuleNetworkView =
  | { hosts: string[]; refused: { at: string; host: string; port: number | null; reason: string | null }[] }
  | { error: string }

export type OwnModule = ModuleListItem & {
  /** The keys its manifest asks for (names only; whether one is saved is not known here). */
  secrets: string[]
  /** null: it lists no hosts, or was never started. */
  reached: ModuleNetworkView | null
}

export type Sharing = { by: string; at: string } | null

export type OwnModules =
  | { ok: true; modules: OwnModule[]; sharing: Sharing }
  /** `unsupported`: this server is not set up to run such modules (nothing is broken). */
  | ({ ok: false; unsupported: boolean } & ErrorReport)

export type StoreView = ({ ok: true } & StoreListing) | ({ ok: false } & ErrorReport)

export function personCtx(user: { id: string }): ToolContext {
  // Callers passed requireCapability first: owner or admin.
  return { principal: { id: user.id, kind: 'human', roles: ['admin'] }, requestId: randomUUID() }
}

/** A kernel refusal in its own words; anything else in the general sentence (the report keeps the cause). */
export const plainRefusal = (err: unknown): string => (err instanceof KernelError ? err.message : genericSentence())

/** `details`: also each module's keys and network, which only the Installed view shows. */
export async function loadOwnModules(user: { id: string }, details: boolean): Promise<OwnModules> {
  const { registry } = await appKernel()
  try {
    const listed = (await registry.execute('modules.list', {}, personCtx(user))) as {
      modules: ModuleListItem[]
      sharing: Sharing
    }
    const modules = await Promise.all(
      listed.modules.map(async (mod): Promise<OwnModule> => {
        if (!details) return { ...mod, secrets: [], reached: null }
        const [secrets, reached] = await Promise.all([secretsOf(mod), networkOf(mod)])
        return { ...mod, secrets, reached }
      }),
    )
    return { ok: true, modules, sharing: listed.sharing }
  } catch (err) {
    return {
      ok: false,
      unsupported: err instanceof KernelError && err.code === 'not_configured',
      ...errorReport(err, {
        attempted: 'Listing the added modules (Settings → Modules)',
        tool: 'modules.list',
        input: {},
        plain: plainRefusal,
      }),
    }
  }

  async function secretsOf(mod: ModuleListItem): Promise<string[]> {
    // No version: it never started, so no manifest is on record yet.
    if (mod.version === null) return []
    const { manifest } = (await registry.execute('modules.get', { id: mod.id }, personCtx(user))) as {
      manifest: { permissions: { secrets: string[] } } | null
    }
    return manifest?.permissions.secrets ?? []
  }

  async function networkOf(mod: ModuleListItem): Promise<ModuleNetworkView | null> {
    if (mod.network.length === 0 || mod.commit === null) return null
    try {
      const n = (await registry.execute('modules.network', { id: mod.id }, personCtx(user))) as {
        reachable: string[]
        refused: { at: string; host: string; port: number | null; reason: string | null }[]
      }
      return {
        hosts: n.reachable,
        refused: n.refused.slice(0, 5).map(({ at, host, port, reason }) => ({ at, host, port, reason })),
      }
    } catch (err) {
      return { error: (err as Error).message }
    }
  }
}

/** Never rejects: the page streams it, and shows a store out of reach as what it is. */
export async function loadStore(user: { id: string }): Promise<StoreView> {
  try {
    const { registry } = await appKernel()
    return { ok: true, ...((await registry.execute('modules.store_list', {}, personCtx(user))) as StoreListing) }
  } catch (err) {
    return {
      ok: false,
      ...errorReport(err, {
        attempted: 'Opening the module store (Settings → Modules › Store)',
        tool: 'modules.store_list',
        input: {},
        plain: plainRefusal,
      }),
    }
  }
}
