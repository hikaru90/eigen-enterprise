import type { TraceHub } from '../../../contracts/sdk/official'

/**
 * Ports Contribute provides (plan/phase-module-releases.md §11): types only.
 *
 * `contribute.install-identity`: the install's one signed identity with the makers' hubs
 * (plan/contribute-phone-home.md §4): its Ed25519 key, sealed beside the company root key, and its
 * registration with the central board at CONTRIBUTE_HUB_URL (no default). The traces module
 * reaches it through this port for its phone-home (contracts/sdk/official/box-traces.ts TraceHubPort), the core composes the module hub's publish signer
 * ($lib/server/module-hub/publish-port.ts) from it, so neither imports Contribute.
 */
export type ContributeInstallKey = {
  installId: string
  /** Ed25519 public key, SPKI DER, base64 (what the hub stores). */
  publicKey: string
  /** Ed25519 private key, PKCS8 DER, base64 (only ever in memory and in the sealed file). */
  privateKey: string
}

export type ContributeInstallIdentity = {
  /** This install's key (made and sealed on first use). */
  installKey(): Promise<ContributeInstallKey>
  /** The central board at CONTRIBUTE_HUB_URL as the traces exporter reaches it, signed with the install key. */
  traceHub: TraceHub
}
