import type { HubPublishClientDeps, HubSigner } from '../../core-modules/company-modules/publish/client'
import type { PublishPort } from '../../core-modules/company-modules/publish/port'
import { APP_VERSION } from '$lib/app-version'
import { hubRegisterV1, signHubRequest } from '$lib/contribute/contract'
import { getPort } from '$lib/module-host/ports'
import type { ContributeInstallIdentity, ContributeInstallKey } from '$lib/ports/contribute'
import { env } from '$lib/server/env/private-env'
import { installKeyOf } from '$lib/server/install-key'
import { CORE_API_VERSION } from '../../../../contracts/core-api-version'
import { createHubPublishPort, fetchModuleHubTransport } from '../../core-modules/company-modules/publish/client'
import { createModuleStoreHub, type ModuleStoreHub } from '../../core-modules/company-modules/store-hub'

/**
 * The live PublishPort of a box (plan/phase-upgrades-u2.md §6, §8), composed
 * here — outside both modules — from the company-modules publish client and
 * the Contribute install identity (port contribute.install-identity): the hub origin from MODULE_HUB_URL
 * (rendered by ee; no default — unset is "module hub not configured"), the
 * install's Contribute key (sealed beside the company root key under
 * TENANT_MASTER_KEY; one identity per install for both hubs), and fetch.
 */

/** A signer over an install key, with the contribute hub's own request signing and register schema. */
export function installSigner(key: ContributeInstallKey): HubSigner {
  return {
    installId: key.installId,
    sign: ({ method, path, body, now }) => signHubRequest({ method, path, body, installId: key.installId, privateKey: key.privateKey, now }),
    registerBody: (appVersion) =>
      JSON.stringify(hubRegisterV1.parse({ v: 1, install_id: key.installId, public_key: key.publicKey, app_version: appVersion })),
  }
}

async function identity(): Promise<HubSigner> {
  const master = env.TENANT_MASTER_KEY
  if (!master?.trim()) throw new Error('TENANT_MASTER_KEY is required to keep the install key the module hub knows this install by')
  // Contribute (an official module) holds the install key: its port, looked up now (§11).
  const contribute = await getPort<ContributeInstallIdentity>('contribute.install-identity')
  return installSigner(await installKeyOf(contribute))
}

const deps: HubPublishClientDeps = {
  hubUrl: () => env.MODULE_HUB_URL,
  identity,
  transport: (origin) => fetchModuleHubTransport(origin),
  appVersion: APP_VERSION,
  coreApi: CORE_API_VERSION,
  now: () => new Date(),
}

let port: PublishPort | null = null

export function livePublishPort(): PublishPort {
  port ??= createHubPublishPort(deps)
  return port
}

let storeHub: ModuleStoreHub | null = null

/** The module store on the same hub, with the same identity (one instance: it keeps the store's list for a few minutes). */
export function liveModuleStoreHub(): ModuleStoreHub {
  storeHub ??= createModuleStoreHub(deps)
  return storeHub
}
