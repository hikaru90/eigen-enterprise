import type { RequestHandler } from './$types'
import { json } from '@sveltejs/kit'
import { KernelError } from '$lib/kernel/errors'
import { getPort } from '$lib/module-host/ports'
import type { ContributeInstallIdentity } from '$lib/ports/contribute'
import { eeInstallAnswer } from '$lib/server/ee-install'

/** Which hub install this box is (see $lib/server/ee-install.ts). */
export const GET: RequestHandler = async () => {
  const r = await eeInstallAnswer(async () => {
    try {
      return await getPort<ContributeInstallIdentity>('contribute.install-identity')
    } catch (err) {
      if (err instanceof KernelError && err.code === 'port_unavailable') return null
      throw err
    }
  })
  return json(r.body, { status: r.status, headers: { 'cache-control': 'no-store' } })
}
