import { EeClient, SubstrateUnavailableError, type HostedAddress } from './client'

/**
 * The company's free address (plan/hosted-address.md H5), as ee reports it.
 * A copy that does not run under ee is not hosted by eigenEnterprise, so it
 * has none: that one state is null, explicitly. Every other ee failure
 * (a malformed field included, see parseHostedAddress) is thrown.
 */
export async function readHostedAddress(
  ee: Pick<EeClient, 'status'> = new EeClient(),
): Promise<HostedAddress | null> {
  try {
    return (await ee.status()).hostedAddress
  } catch (err) {
    if (err instanceof SubstrateUnavailableError) return null
    throw err
  }
}
