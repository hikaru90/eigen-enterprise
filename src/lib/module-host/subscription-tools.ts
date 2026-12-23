import { z } from 'zod'
import { KernelError } from '$lib/kernel/errors'
import type { ToolDescriptor } from '$lib/kernel/types'
import type { ModuleSubscriptionStatus } from './subscriptions'

/**
 * The official modules' event subscriptions as a read tool (plan/phase-crm.md C0; subscriptions.ts):
 * per module the event types it listens to, whether it is on, how far behind it is and what fails.
 * Owner or admin (Settings → Modules' capability, modules.manage); the CLI, MCP and the agent read
 * what the plugins page shows.
 */

export const KERNEL_MODULE_SUBSCRIPTION_TOOL_NAMES = ['kernel.module_subscriptions'] as const

export type ModuleSubscriptionPort = {
  /** Whether this person may manage plugins (owner or admin). */
  canManage(userId: string): Promise<boolean>
  status(): Promise<ModuleSubscriptionStatus[]>
}

export const moduleSubscriptionsOutput = z.object({
  modules: z.array(
    z.object({
      id: z.string(),
      version: z.string(),
      types: z.array(z.string()),
      active: z.boolean(),
      lastDeliveredAt: z.string().nullable(),
      waiting: z.number().int(),
      waitingCapped: z.boolean(),
      oldestWaitingAt: z.string().nullable(),
      failing: z
        .object({
          since: z.string(),
          attempts: z.number().int(),
          nextAttemptAt: z.string().nullable(),
          error: z.string().nullable(),
        })
        .nullable(),
      dropped: z.number().int(),
    }),
  ),
})

export function createModuleSubscriptionTools(deps: { port: ModuleSubscriptionPort }): ToolDescriptor[] {
  const { port } = deps
  return [
    {
      name: 'kernel.module_subscriptions',
      module: 'kernel',
      summary:
        'Read the official modules’ event subscriptions: per module (id, version) the kernel event types it listens to, whether it is switched on (only an active module gets events; switched off they wait), when its last event was delivered, how many wait for it (waiting, counted up to 1000: waitingCapped) and since when (oldestWaitingAt), and, when its head event keeps failing, since when, how many attempts, the next try and the error (failing); dropped counts events given up after failing for 24 h. Owner or admin.',
      auditClass: 'read',
      inputSchema: z.object({}).strict(),
      outputSchema: moduleSubscriptionsOutput,
      permission: { roles: ['admin', 'agent'] },
      handler: async (ctx) => {
        if (ctx.principal.kind !== 'human')
          throw new KernelError(
            'no_person',
            'This runs as a person (their own capability); this call runs as no person.',
          )
        if (!(await port.canManage(ctx.principal.id)))
          throw new KernelError(
            'permission_denied',
            'Only the owner or an admin can see the modules’ event subscriptions.',
          )
        return { modules: await port.status() }
      },
    },
  ]
}
