import { isIP } from 'node:net'
import { toolError, type HostingStatus, type MailDomain, type ModuleHosting } from 'eigen-sdk/official'
import { registrableDomainOf } from 'eigen-sdk/official/hostname'
import type {
  BoughtDomain,
  DomainView,
  HostedAddress,
  HostedAddressView,
  HostView,
  Shows,
} from './published/domains'
import {
  callsRecords,
  claimRecord,
  fromMailRecords,
  normalizeName,
  webRecords,
  type ExpectedRecord,
} from './dns'

/**
 * The domains view (plan/domains-one-claim.md "The model"): domain → hostnames
 * → what each shows → expected records (computed, structure) → what DNS says
 * → certificate. Composed from the stores that run things, never copied.
 */

/** A mail domain as the email platform keeps it (port email.mail-domains; modules don't import each other). */
export type { MailDomain } from 'eigen-sdk/official'

// The view's shapes are this module's published wire format (published/domains.ts): domains.list answers them.
export type { DomainsList, DomainsSourceError, DomainView, HostedAddressView, HostEmail, HostView } from './published/domains'

/** A host before its records are looked up. */
export type PlannedHost = Omit<HostView, 'records'> & { expected: ExpectedRecord[] }

/**
 * The address the box's web hosts and calls host must point at: ee's
 * `settings.rtcNodeIp`, the public IP set explicitly at install
 * (`ee bootstrap --node-ip`, never guessed) — the address browsers reach this
 * server on, through a router too. Missing → loud: no record is invented.
 */
export function boxAddress(status: HostingStatus): { ip: string; family: 4 | 6 } {
  const raw: unknown = (status.settings as Record<string, unknown>).rtcNodeIp
  const family = typeof raw === 'string' ? isIP(raw) : 0
  if (typeof raw !== 'string' || family === 0) {
    throw toolError(
      'not_configured',
      "This server has no public address on record (ee's settings.rtcNodeIp, set with `ee bootstrap --node-ip`), so the DNS records its web addresses need cannot be computed.",
    )
  }
  return { ip: raw, family: family as 4 | 6 }
}

function addressRecords(
  host: string,
  box: { ip: string; family: 4 | 6 },
  purpose: 'web' | 'calls',
): ExpectedRecord[] {
  if (box.family === 6) return [{ name: normalizeName(host), type: 'AAAA', value: box.ip, purpose }]
  return purpose === 'web'
    ? webRecords({ host, ipv4: box.ip, ipv6: null })
    : callsRecords({ host, ipv4: box.ip })
}

/** Every host the company uses, with what it shows, its email, its expected records and its certificate. */
export function planHosts(input: {
  status: HostingStatus | null
  mail: readonly MailDomain[]
  /** The host's rules for what ee serves on a host (ctx.hosting). */
  hosting: Pick<ModuleHosting, 'showsOf' | 'httpsOnlyOf'>
}): PlannedHost[] {
  const { status, hosting } = input
  const hosts = new Set<string>()
  if (status) {
    const s = status.settings
    for (const h of [
      s.consoleHost,
      s.publicHost,
      s.callsHost,
      ...status.routes.map((r) => r.host),
    ]) {
      if (h) hosts.add(h)
    }
    // A claimed host shows up even before it is routed (it waits on its TXT).
    for (const c of status.claims ?? []) hosts.add(c.host)
  }
  const mailByName = new Map(input.mail.map((d) => [normalizeName(d.name), d]))
  for (const name of mailByName.keys()) hosts.add(name)

  let box: { ip: string; family: 4 | 6 } | null = null
  const address = (s: HostingStatus) => (box ??= boxAddress(s))

  return [...hosts].sort().map((host): PlannedHost => {
    const shows: Shows = status ? hosting.showsOf(status, host) : { kind: 'nothing' }
    const mail = mailByName.get(host) ?? null
    const expected: ExpectedRecord[] = []
    if (status && shows.kind === 'calls')
      expected.push(...addressRecords(host, address(status), 'calls'))
    else if (status && shows.kind !== 'nothing')
      expected.push(...addressRecords(host, address(status), 'web'))
    const claim = status?.claims?.find((c) => c.host === host) ?? null
    if (claim) expected.push(claimRecord({ host, token: claim.txtValue }))
    if (mail) expected.push(...fromMailRecords(mail.records))
    return {
      host,
      shows,
      email: mail ? { sending: mail.sendable, receiving: mail.receiving } : null,
      claim: claim ? { verified: claim.verified } : null,
      expected,
      certificate: status?.certificates?.find((c) => c.host === host) ?? null,
      httpsOnly: status ? hosting.httpsOnlyOf(status, host) : null,
    }
  })
}

/**
 * The domain a host belongs to: the hosted mail domain for it and every name
 * under it (DNS hierarchy: that zone is the company's, not eigenenterprise.app),
 * else the registrable domain; a name without one (no public suffix) stands alone.
 */
export function domainOf(host: string, hosted: HostedAddress | null = null): string {
  if (hosted && (host === hosted.mailDomain || host.endsWith(`.${hosted.mailDomain}`))) return hosted.mailDomain
  return registrableDomainOf(host) ?? host
}

/** The hosted address with its state, from ee's settings and the mail domains. */
export function hostedView(status: HostingStatus | null, mail: readonly MailDomain[]): HostedAddressView | null {
  const hosted = status?.hostedAddress ?? null
  if (!hosted) return null
  const m = mail.find((d) => normalizeName(d.name) === hosted.mailDomain)
  const publicHost = status?.settings.publicHost ?? null
  return {
    ...hosted,
    mail: m ? (m.sendable ? 'ready' : 'verifying') : 'unused',
    site: publicHost === hosted.siteHost ? 'live' : publicHost === null ? 'waiting' : 'own_domain',
  }
}

/** Hosts grouped into their domains (apex first), bought domains included even before anything uses them. */
export function groupDomains(
  hosts: readonly HostView[],
  bought: readonly BoughtDomain[],
  hosted: HostedAddress | null = null,
): DomainView[] {
  const boughtBy = new Map(bought.map((b) => [normalizeName(b.name), b]))
  const byDomain = new Map<string, HostView[]>()
  for (const name of boughtBy.keys()) byDomain.set(name, [])
  for (const h of hosts) {
    const name = domainOf(h.host, hosted)
    byDomain.set(name, [...(byDomain.get(name) ?? []), h])
  }
  return [...byDomain.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, list]): DomainView => {
      const owned = boughtBy.get(name)
      return {
        name,
        source: owned ? 'bought' : name === hosted?.mailDomain ? 'hosted' : 'connected',
        bought: owned
          ? {
              state: owned.state,
              error: owned.error,
              renewsAt: owned.renewsAt,
              autoRenew: owned.autoRenew,
            }
          : null,
        hosts: [...list].sort((a, b) =>
          a.host === name ? -1 : b.host === name ? 1 : a.host.localeCompare(b.host),
        ),
      }
    })
}
