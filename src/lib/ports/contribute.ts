/**
 * Ports Contribute provides (plan/phase-module-releases.md §11): types only, published by the module
 * (modules/contribute/published/ports.ts, the SDK's byte copy). `contribute.install-identity`: the
 * install's one signed identity with the makers' hubs; the core composes the traces phone-home
 * ($lib/server/traces/contribute-hub.ts) and the module hub's publish signer
 * ($lib/server/module-hub/publish-port.ts) from it, so neither imports Contribute.
 */
export type {
  ContributeInstallIdentity,
  ContributeInstallKey,
  InstallHubResponse,
  InstallTraceHub,
} from '../../../contracts/sdk/official/published/contribute/ports'
