import type { ConnectHubRequest } from '../../../../modules/connect-hub/service'

/**
 * The relay's signed-request check, composed here in the core (like $lib/server/traces/hub-route):
 * the Contribute hub's install signature (one identity per install, its replay + rate limits
 * included). connect-hub never imports Contribute's code; it gets this function as a dependency.
 * Throws the hub's HubError (401/403/429) when the signature does not hold.
 */
export async function hubInstallAuthenticate(req: ConnectHubRequest): Promise<{ installId: string }> {
  const [{ contributeHubDeps }, { authenticate }] = await Promise.all([
    import('../../../../modules/contribute-hub/live'),
    import('../../../../modules/contribute-hub/service'),
  ])
  return { installId: (await authenticate(await contributeHubDeps(), req)).installId }
}
