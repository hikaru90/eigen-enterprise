import type { HubDeps } from './service'
import type { ContributeHubBoard } from './published/wire'
import { drizzle } from 'drizzle-orm/postgres-js'
import type { OfficialModuleContext } from '../../contracts/sdk/official'
import { dbHubStore } from './db-store'
import { CONTRIBUTE_HUB_MODULE_ID } from './manifest'
import * as schema from './schema'

/**
 * Live wiring (imported lazily, so loading the module touches no database), through the SDK
 * context: the DB store over the app pool (company-level tables, schema.ts) and the wall clock.
 */

let deps: HubDeps | null = null

export async function contributeHubDeps(ctx: OfficialModuleContext): Promise<HubDeps> {
  if (deps) return deps
  deps = { store: dbHubStore(drizzle(await ctx.data.companyTables(), { schema })), now: () => Date.now() }
  return deps
}

/** Whether this install is the central board (the owner switched the module on). */
export function contributeHubActive(ctx: OfficialModuleContext): Promise<boolean> {
  return ctx.activations.get(CONTRIBUTE_HUB_MODULE_ID)
}

/**
 * Port contribute-hub.board (plan/phase-module-releases.md §11): Make a wish (an official module)
 * reads what every install shared through it. The port registry checks that this module is on.
 */
export function contributeHubBoardPort(ctx: OfficialModuleContext): ContributeHubBoard {
  return {
    list: async (statuses) => {
      const { listHubProposals } = await import('./service')
      return listHubProposals(await contributeHubDeps(ctx), statuses)
    },
  }
}
