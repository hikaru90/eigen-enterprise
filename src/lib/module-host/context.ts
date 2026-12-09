import type { WiredKernel } from '$lib/kernel/wiring'
import type { HostOAuth } from '$lib/server/oauth'
import { hostOAuth } from '$lib/server/oauth/live'
import { bindPortActivations, portAccess, type PortAccess } from './ports'

/**
 * The kernel an official module is loaded into (as core module wiring sees it): what the loader
 * and the from-source registration are given.
 */
export type OfficialToolContext = Pick<
  WiredKernel,
  'registry' | 'modules' | 'activations' | 'eventSink' | 'approvals'
>

/**
 * What `tools(ctx)`, `ports(ctx)` and `start(ctx)` of an official module receive
 * (plan/phase-module-releases.md §11; contract `OfficialModuleContext`): the kernel plus `ports`,
 * whose `get` resolves at call time, and `oauth`, the host OAuth service
 * (plan/phase-seo-modules.md S5): `ctx.oauth.client(moduleId, { providers: { google: { scopes } } })`
 * declares what the module needs and returns its client (sign-in, access tokens, disconnect).
 */
export type OfficialModuleContext = OfficialToolContext & { ports: PortAccess; oauth: Pick<HostOAuth, 'client'> }

/** The one context for a kernel; binds its activation store for ports and embeds. */
export function officialModuleContext(kernel: OfficialToolContext): OfficialModuleContext {
  bindPortActivations(kernel.activations)
  return {
    registry: kernel.registry,
    modules: kernel.modules,
    activations: kernel.activations,
    eventSink: kernel.eventSink,
    approvals: kernel.approvals,
    ports: portAccess(kernel.activations),
    oauth: { client: (moduleId, declaration) => hostOAuth().client(moduleId, declaration) },
  }
}
