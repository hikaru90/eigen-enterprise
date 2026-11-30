import { getPort } from '$lib/module-host/ports'
import type { ContributeInstallIdentity } from '$lib/ports/contribute'
import type { TraceHub } from '$lib/traces/transport'

/**
 * The core's side of the traces phone-home (plan/traces-phone-home.md §3,
 * plan/phase-module-releases.md §10 step 5, §11): the install's identity, registration and hub
 * transport are Contribute's (one signed identity per install, CONTRIBUTE_HUB_URL, no default).
 * Contribute is an official module, so they come through its port `contribute.install-identity`,
 * looked up on every call (port_unavailable when Contribute is not loaded). The traces module
 * (loaded from its bundle) sends through this and never imports Contribute.
 */
const identity = () => getPort<ContributeInstallIdentity>('contribute.install-identity')

export async function contributeTraceHub(): Promise<TraceHub> {
  const hub = (await identity()).traceHub
  return {
    config: () => hub.config(),
    ready: async () => (await identity()).traceHub.ready(),
    send: async (req) => (await identity()).traceHub.send(req),
    unauthorized: async () => (await identity()).traceHub.unauthorized(),
  }
}

/** The makers' own install (the central Contribute board is on): it sends nothing. */
export async function isTracesHubInstall(): Promise<boolean> {
  const { appKernel } = await import('$lib/server/boot')
  const { CONTRIBUTE_HUB_MODULE_ID } = await import('../../../../modules/contribute-hub/manifest')
  return (await appKernel()).activations.get(CONTRIBUTE_HUB_MODULE_ID)
}
