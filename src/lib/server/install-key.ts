import type { ContributeInstallIdentity, ContributeInstallKey } from '$lib/ports/contribute'

/**
 * The install's one signed identity, asked for by one caller at a time. Contribute makes the key on
 * first use: two callers at the same moment each made one, so the saved id belonged to one key and
 * the file held the other, and every hub request failed from then on (v0.6.21: the Store tab asks the
 * hub two things at once). Everyone who asks while a request runs gets that request's answer. The core
 * asks for the key only through here.
 */
const running = new WeakMap<ContributeInstallIdentity, Promise<ContributeInstallKey>>()

export function installKeyOf(port: ContributeInstallIdentity): Promise<ContributeInstallKey> {
  const asked = running.get(port)
  if (asked) return asked
  const asking = port.installKey().finally(() => running.delete(port))
  running.set(port, asking)
  return asking
}
