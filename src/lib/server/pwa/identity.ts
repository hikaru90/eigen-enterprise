import { identityTokens, type IdentityTokens } from '$lib/pwa/identity'
import { companyIdentity } from '$lib/server/overview/sources'

/** This instance's app identity: the company's name and its logo, in the app's own colors. */
export async function loadIdentityTokens(): Promise<IdentityTokens> {
  const company = await companyIdentity()
  return identityTokens(company.name, company.logo?.sha256 ?? null)
}
