import type { HubModuleManifest } from 'eigen-sdk/official'

export const CONNECT_HUB_MODULE_ID = 'connect-hub'

/** The makers' read of the relay: providers offered, redirect URIs to register, today's counts (no tokens). */
export const CONNECT_HUB_TOOL_NAMES = ['connect_hub.status'] as const

/**
 * Sign-in relay (plan/phase-connect-relay.md R1): signs people of every install in at Google /
 * Microsoft with the makers' own app, over the signed /api/hub/connect/* endpoints (the install
 * identity is the Contribute hub's). Active only on the makers' instance — NOT self-seeded: it
 * stays off everywhere until the owner switches it on (kernel.module_activate). While it is off
 * its API answers 404. Internal: no sidebar entry, no page.
 */
export const connectHubManifest: HubModuleManifest = {
  id: CONNECT_HUB_MODULE_ID,
  name: 'Sign-in relay',
  internal: true,
  // Its signed requests are authenticated through contribute-hub's install-auth port, which only
  // answers while contribute-hub is on: activation is refused without it (kernel.module_activate).
  requires: ['contribute-hub'],
  version: '0.1.0',
  description: 'One-click Connect for every install: Google / Microsoft sign-in with eigenEnterprise’s own app. Keeps no tokens.',
  toolNamespaces: [CONNECT_HUB_MODULE_ID, 'connect_hub'],
  tools: [...CONNECT_HUB_TOOL_NAMES],
  permissions: { roles: ['admin', 'agent'] },
}
