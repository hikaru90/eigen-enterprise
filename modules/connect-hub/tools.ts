import { z } from 'zod'
import type { ToolDescriptor } from '$lib/kernel/types'
import { CONNECT_HUB_MODULE_ID } from './manifest'
import { status, type ConnectHubDeps, type ConnectHubStatus } from './service'

/**
 * connect_hub.* kernel tools: the makers' read of the sign-in relay (plan/phase-connect-relay.md
 * R1) — which providers it offers, the redirect URIs to register on the makers' Google /
 * Microsoft app, and today's starts / redeems / refreshes / failures. Never a token.
 */

const statusInput = z.object({}).strict()

type StatusDeps = Pick<ConnectHubDeps, 'store' | 'settings' | 'origin' | 'now'>

export function createConnectHubTools(
  opts: { deps?: () => Promise<StatusDeps>; active?: () => Promise<boolean> } = {},
): ToolDescriptor[] {
  const deps = opts.deps ?? (async () => (await import('./live')).connectHubDeps())
  const active = opts.active ?? (async () => (await import('./live')).connectHubActive())
  return [
    {
      name: 'connect_hub.status',
      module: CONNECT_HUB_MODULE_ID,
      summary:
        'The sign-in relay on this instance: active, origin, per provider (google, microsoft) whether the makers’ app is configured, the scopes offered and the redirect URIs to register on that app, and today’s starts, redeems, refreshes and failures. No tokens.',
      auditClass: 'read',
      inputSchema: statusInput,
      permission: { roles: ['admin', 'agent'] },
      handler: async (_ctx, input): Promise<ConnectHubStatus> => {
        statusInput.parse(input ?? {})
        return status(await deps(), await active())
      },
    },
  ]
}
