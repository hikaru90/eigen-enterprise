import type { BoughtDomain } from '$lib/domains/contract'
import type { OfficialModuleContext } from '$lib/module-host/context'
import type { EmailMailDomains } from '$lib/ports/email'

/**
 * The domains module's live wiring (plan/phase-module-releases.md §10, §11): the module context the
 * module host binds (official.ts), Email's port `email.mail-domains` looked up at call time, and the
 * domains bought through eigenEnterprise.
 */
let context: OfficialModuleContext | null = null

export function bindDomainsContext(ctx: OfficialModuleContext): void {
  context = ctx
}

function ctx(): OfficialModuleContext {
  if (!context)
    throw new Error('Domains is not loaded: its module context is bound when the module host registers it (official.ts)')
  return context
}

/** Email's mail domains and sending mode (port email.mail-domains), resolved on every call. */
export const mailDomains = (): Promise<EmailMailDomains> => ctx().ports.get<EmailMailDomains>('email.mail-domains')

/** Domains bought through eigenEnterprise; a box without the domains service (EE_DOMAINS_* unset) has none. */
export async function liveBoughtDomains(): Promise<BoughtDomain[]> {
  const [{ domainsFromEnv }, { domainsClient }] = await Promise.all([
    import('$lib/server/domains/env'),
    import('$lib/server/domains/client'),
  ])
  const config = domainsFromEnv()
  return config ? domainsClient(config).list() : []
}
