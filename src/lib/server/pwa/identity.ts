import { identityTokens, type IdentityTokens } from '$lib/pwa/identity'
import { findActiveVisualTokens } from '$lib/server/brand-theme/active-visual-set'
import { companyIdentity } from '$lib/server/overview/sources'

/** This instance's app identity: the company's name, its logo and its active brand. */
export async function loadIdentityTokens(): Promise<IdentityTokens> {
  const [company, visualSet] = await Promise.all([companyIdentity(), findActiveVisualTokens()])
  return identityTokens(company.name, visualSet?.cssVars ?? null, company.logo?.sha256 ?? null)
}
