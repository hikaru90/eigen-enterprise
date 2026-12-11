import { z } from 'zod'
import type { EeAppUsage, ToolDescriptor } from 'eigen-sdk/official'
import { liveEeFailureOf, liveServer, type EeFailureOf } from '../live'
import { WEBSITE_MODULE_ID } from '../manifest'
import { AppUserError } from './contract'
import { defaultServiceStore, type ServiceStore } from './store'

/**
 * Bandwidth + memory per app (wish 2e591a0e): `website.app_usage` reads ee's per-app usage —
 * memory now/peak and network in/out since the live unit started. Unreadable metrics stay
 * `{ available: false, reason }` all the way to the card.
 */

export const APP_USAGE_TOOL = 'website.app_usage'

export type AppUsage = EeAppUsage

export type UsageToolDeps = { usage?: (name: string) => Promise<AppUsage>; services?: ServiceStore; eeFailureOf?: EeFailureOf }

const nameInput = z
  .object({
    name: z
      .string()
      .regex(/^[a-z][a-z0-9-]{1,30}$/, 'app name: lowercase letters, digits, dashes (2–31)'),
  })
  .strict()

export function createUsageTools(deps: UsageToolDeps = {}): ToolDescriptor[] {
  const usage = deps.usage ?? ((name: string) => liveServer().usage(name))
  const services = deps.services ?? defaultServiceStore()
  const failureOf = deps.eeFailureOf ?? liveEeFailureOf
  return [
    {
      name: APP_USAGE_TOOL,
      module: WEBSITE_MODULE_ID,
      summary:
        "An app's resource usage on this server: memory now and peak, and network bytes in/out since its live version started (a deploy or restart resets them). A figure the server cannot read comes back as not available, with the reason.",
      auditClass: 'read',
      inputSchema: nameInput,
      permission: { roles: ['admin', 'agent'] },
      handler: async (_ctx, input) => {
        const { name } = nameInput.parse(input)
        if (!(await services.get(name))) throw new AppUserError(`There is no app called ${name}.`)
        try {
          return await usage(name)
        } catch (err) {
          const failure = failureOf(err)
          if (failure?.kind === 'unavailable')
            throw new AppUserError(
              "The server's deploy agent is not reachable, so usage cannot be read.",
              { cause: err },
            )
          if (failure?.kind === 'server' && failure.status === 404)
            throw new AppUserError(`The server runs nothing called ${name}.`, { cause: err })
          if (failure?.kind === 'server')
            throw new AppUserError(
              `The server's deploy agent could not read the usage of ${name}: ${failure.message}`,
              { cause: err },
            )
          throw err
        }
      },
    },
  ]
}
