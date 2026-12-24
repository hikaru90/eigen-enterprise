import type { ContributeInstallIdentity } from '$lib/ports/contribute'
import { installKeyOf } from './install-key'

/**
 * GET /.well-known/ee-install → `{ v: 1, install_id }`: which hub install this box is. eigenEnterprise
 * Cloud asks the boxes it hosts or adopted (its install-links.ts, every 30 minutes, over https to the
 * company's own console host) so the makers see which company a wish on the Make a wish board came
 * from (owner 2026-12-17). Public on purpose: the install id is not a secret (every signed hub request
 * carries it in a header) and gives no access by itself. 404 when no module provides the install
 * identity (Contribute not installed or switched off).
 */
export type InstallIdAnswer = { status: 200; body: { v: 1; install_id: string } } | { status: 404; body: { error: string } }

export async function eeInstallAnswer(identity: () => Promise<ContributeInstallIdentity | null>): Promise<InstallIdAnswer> {
  const port = await identity()
  if (!port) return { status: 404, body: { error: 'this install has no hub identity (Contribute is not installed or is switched off)' } }
  const { installId } = await installKeyOf(port)
  return { status: 200, body: { v: 1, install_id: installId } }
}
