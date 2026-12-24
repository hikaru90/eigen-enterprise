import { KernelError } from '$lib/kernel/errors'
import type { ModuleWorkloadPort } from '$lib/kernel/module-host/types'
import { EeClient, SubstrateError, SubstrateUnavailableError } from '$lib/server/ee/client'
import { workloadName } from '../../../../contracts/module-manifest'
import { moduleHubSchema, trustedHubKeys } from '../../../../ee/src/hub-key'

/**
 * The module host's ee port over ee's control API (plan/phase-upgrades-u2.md
 * §5; ee implements the verbs in ee/src/modules.ts). Without ee the kernel
 * fails loud with the plan's sentence — there is no other way to run modules.
 */
export const NO_EE_SENTENCE = 'Running modules needs the eigenEnterprise server (ee)'

async function onEe<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (err) {
    if (err instanceof SubstrateUnavailableError) {
      throw new KernelError('not_configured', `${NO_EE_SENTENCE}: ${err.message}`)
    }
    throw err
  }
}

export function eeModuleWorkload(client: EeClient = new EeClient()): ModuleWorkloadPort {
  return {
    deploy: (r) => onEe(() => client.deployModule(r)),
    dryRun: (r) => onEe(() => client.dryRunModule(r)),
    list: () => onEe(() => client.modules()),
    get: (id) => onEe(() => client.module(id)),
    stop: (id, body) => onEe(() => client.stopModule(id, body)),
    start: (id, body) => onEe(() => client.startModule(id, body)),
    logs: (id, lines) => onEe(() => client.moduleLogs(id, lines)),
    egress: (id) => onEe(() => client.moduleEgress(id)),
    remove: (id, body) => onEe(() => client.removeModule(id, body)),
    setSecret: async (id, body) => {
      let reconcileError: string | null
      try {
        ;({ reconcileError } = await onEe(() => client.setSecret({ workload: workloadName(id), ...body })))
      } catch (err) {
        // ee knows a module only once its first version is built and tested.
        if (err instanceof SubstrateError && err.status === 404) {
          throw new KernelError('module_not_running', `“${id}” is still being installed. Set the key once it runs.`, { module: id })
        }
        throw err
      }
      if (reconcileError) {
        throw new KernelError('module_not_running', `The key is saved, but the server could not apply it: ${reconcileError}`, { module: id })
      }
    },
  }
}

/**
 * The hub keys this server trusts module receipts under: ee's own rule (ee/src/hub-key.ts) over
 * the hub root chose (`settings.moduleHub` in ee's status), so the kernel and ee never disagree.
 */
export async function trustedModuleHubKeys(client: EeClient = new EeClient()): Promise<string[]> {
  const settings = (await onEe(() => client.status())).settings as Record<string, unknown>
  const hub = moduleHubSchema.safeParse(settings.moduleHub)
  if (!hub.success) {
    throw new KernelError('not_configured', "This server doesn't say which module hub it trusts, so nothing from the store can be checked. Update eigenEnterprise.", {
      detail: hub.error.issues[0]?.message,
    })
  }
  return trustedHubKeys(hub.data)
}
