import { KernelError } from '$lib/kernel/errors'
import { getPort } from '$lib/module-host/ports'
import type { CoworkersDirectoryPort, CoworkerView } from '$lib/ports/coworkers'
import { SubstrateError, SubstrateUnavailableError } from '$lib/server/ee/client'

/**
 * Who may look into, sign in to and sign out a co-worker's browser: an admin, or a person the
 * co-worker answers to. The one rule, for the browser.* tools and the live view's picture and input.
 */
export type Overseer = { id: string; roles: readonly string[] }

export async function coworkerCard(id: string): Promise<CoworkerView> {
  return (await getPort<CoworkersDirectoryPort>('coworkers.directory')).get(id)
}

export function mayOversee(who: Overseer, coworker: Pick<CoworkerView, 'accountableHumans'>): boolean {
  return who.roles.includes('admin') || coworker.accountableHumans.some((h) => h.id === who.id)
}

export async function assertOverseer(
  who: Overseer,
  coworkerId: string,
  card: (id: string) => Promise<CoworkerView> = coworkerCard,
): Promise<CoworkerView> {
  const coworker = await card(coworkerId)
  if (!mayOversee(who, coworker)) {
    throw new KernelError('permission_denied', "Only an admin or a person this co-worker answers to may use its browser's sign-ins and live view.")
  }
  return coworker
}

/** ee's refusals in the kernel's closed set of codes; anything else stays what it is. */
export function browserError(err: unknown): unknown {
  if (err instanceof SubstrateUnavailableError) {
    return new KernelError('not_configured', 'The browser runs only where ee runs eigenEnterprise; it is not available here.')
  }
  if (!(err instanceof SubstrateError)) return err
  switch (err.type) {
    case 'urn:ee:browser_busy':
    case 'urn:ee:browser_held':
      return new KernelError('run_in_progress', err.message)
    case 'urn:ee:browser_unavailable':
      return new KernelError('not_configured', err.message)
    case 'urn:ee:invalid_input':
    case 'urn:ee:browser_no_page':
    case 'urn:ee:browser_element':
    case 'urn:ee:browser_failed':
      return new KernelError('invalid_input', err.message)
  }
  return err
}

/** The live view has no picture: the browser is closed. */
export const isClosed = (err: unknown): boolean => err instanceof SubstrateError && err.type === 'urn:ee:browser_no_page'
