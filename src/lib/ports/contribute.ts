/**
 * Ports Contribute provides (plan/phase-module-releases.md §11): types only, published by the module
 * (modules/contribute/published/ports.ts, the SDK's byte copy). `contribute.install-identity`: the
 * install's one signed identity with the makers' hubs; the traces module reaches it for its phone-home
 * (contracts/sdk/official/box-traces.ts TraceHubPort), and the core composes the module hub's publish signer
 * ($lib/server/module-hub/publish-port.ts) from it, so neither imports Contribute.
 */
export type {
  ContributeInstallIdentity,
  ContributeInstallKey,
  InstallHubResponse,
  InstallTraceHub,
} from '../../../contracts/sdk/official/published/contribute/ports'
