import type { BoughtDomain } from '$lib/domains/contract'
import type { ToolDescriptor } from '$lib/kernel/types'
import { loadOfficialDefinition } from '$lib/module-host/source'
import type { EmailMailDomains, HostedMailUse, MailDomain, ModuleHosting, ModuleRegistrar } from '../../../../contracts/sdk/official'

/**
 * The domains module (hikaru90/ee-mod-domains, pinned in modules.lock.json) as the core's specs drive
 * it: its verified bundle, its context bound to the core's real services (ctx.hosting, ctx.registrar)
 * or a spec's own, and live DNS replaced by a spec's fake. The bundle resolves DNS through
 * node:dns/promises' Resolver: a spec mocks that module with `dnsModule` (vi.mock is hoisted into the
 * spec) and sets the answers with `setDns`. The bundle caches answers for a minute on Date.now: a spec
 * moves the clock past that (vi.setSystemTime) to start from fresh answers.
 */

export type DnsResolver = {
  resolve4(name: string): Promise<string[]>
  resolve6(name: string): Promise<string[]>
  resolveCname(name: string): Promise<string[]>
  resolveTxt(name: string): Promise<string[][]>
  resolveMx(name: string): Promise<Array<{ exchange: string; priority: number }>>
}

/** The bundle's DNS cache lifetime (DNS_TTL_MS in the module's tools). */
export const DOMAINS_DNS_TTL_MS = 60_000

const dns: { current: DnsResolver | null } = { current: null }

export function setDns(resolver: DnsResolver): void {
  dns.current = resolver
}

function current(): DnsResolver {
  if (!dns.current) throw new Error('domains-bundle-fixture: no fake DNS set (setDns)')
  return dns.current
}

/** node:dns/promises for the bundle: its Resolver asks the fake DNS a spec set. */
export const dnsModule = {
  Resolver: class {
    resolve4 = (n: string) => current().resolve4(n)
    resolve6 = (n: string) => current().resolve6(n)
    resolveCname = (n: string) => current().resolveCname(n)
    resolveTxt = (n: string) => current().resolveTxt(n)
    resolveMx = (n: string) => current().resolveMx(n)
  },
}

export type DomainsBundleDeps = {
  hosting: ModuleHosting
  mail?: () => Promise<MailDomain[]>
  mode?: EmailMailDomains['mode']
  bought?: () => Promise<BoughtDomain[]>
  registrar?: ModuleRegistrar
  hostedMail?: (mailDomain: string, by: string) => Promise<HostedMailUse>
}

/** Binds the bundle's context to `deps` (as the loader does) and returns its tools. */
export async function domainsBundleTools(deps: DomainsBundleDeps): Promise<ToolDescriptor[]> {
  const definition = await loadOfficialDefinition('domains')
  const notHere = (what: string) => async (): Promise<never> => {
    throw new Error(`domains-bundle-fixture: ${what} is not part of this spec`)
  }
  const mailDomains: EmailMailDomains = {
    list: deps.mail ?? (async () => []),
    mode: deps.mode ?? notHere('the email sending mode'),
    useHosted: deps.hostedMail ?? notHere('the hosted mail domain'),
  }
  const registrar: ModuleRegistrar = deps.registrar ?? {
    configured: async () => true,
    bought: deps.bought ?? (async () => []),
    registrantDefaults: notHere('the registrant prefill'),
  }
  const ctx = {
    moduleId: 'domains',
    hosting: deps.hosting,
    registrar,
    ports: {
      get: async (name: string) => {
        if (name !== 'email.mail-domains') throw new Error(`domains-bundle-fixture: no port ${name}`)
        return mailDomains
      },
    },
  }
  return (await definition.tools(ctx)) as ToolDescriptor[]
}

/** The bundle's Settings › Domains page server (load + actions), as its mount serves it. */
export async function domainsSettingsPage(): Promise<{
  load: (event: never) => Promise<unknown>
  actions: Record<string, (event: never) => Promise<unknown>>
}> {
  const definition = (await loadOfficialDefinition('domains')) as unknown as {
    routes: Array<{ pattern: string; page?: { load?: (e: never) => Promise<unknown>; actions?: Record<string, (e: never) => Promise<unknown>> } }>
  }
  const route = definition.routes.find((r) => r.pattern === '/settings/domains')
  if (!route?.page?.load || !route.page.actions) throw new Error('the domains bundle has no /settings/domains page with load and actions')
  return { load: route.page.load, actions: route.page.actions }
}
