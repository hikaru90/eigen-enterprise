import type { BoughtDomain } from '$lib/domains/contract'
import type { ErrorReport } from '$lib/errors/agent-report'
import type { Shows } from '$lib/server/domains/targets'
import type { EeCertificate, HostedAddress } from '$lib/server/ee/client'

/**
 * What `domains.list` answers (plan/domains-one-claim.md "The model"), as the core reads it: types
 * only. The domains module (modules/domains, an official module loaded from its bundle,
 * plan/phase-module-releases.md §10) builds these; the core's website pages and the shared host
 * components read them through the registry tool, so the shape lives here, with the core.
 */

export type RecordType = 'A' | 'AAAA' | 'CNAME' | 'TXT' | 'MX'

export type ExpectedRecord = {
  /** Lowercase FQDN without trailing dot. */
  name: string
  type: RecordType
  value: string
  /** MX only; when absent the priority is not compared. */
  priority?: number
  /** What the record is for: web, claim, calls, mail_<email purpose>. */
  purpose: string
}

export type ObservedStatus = 'ok' | 'missing' | 'wrong' | 'lookup_failed'

export type ObservedRecord = ExpectedRecord & {
  status: ObservedStatus
  /** What live DNS returned for (name, type), as display strings ("10 mx.example.com" for MX). */
  observed: string[]
  /** The resolver's error code (or message) when status is lookup_failed; otherwise null. */
  error: string | null
}

export type HostEmail = { sending: boolean; receiving: boolean }

export type HostView = {
  host: string
  shows: Shows
  /** Email rides along on the same name (A and MX don't clash); null = not a mail domain. */
  email: HostEmail | null
  records: ObservedRecord[]
  /** Managed box: the control plane's claim on this host (its `_ee-verify` TXT is in `records`); null = no claim. */
  claim: { verified: boolean } | null
  /** ee's certificate for the host; null when ee does not serve it. */
  certificate: EeCertificate | null
  /** HTTP redirects to HTTPS (true), or the host also answers unencrypted (false); null when ee does not serve it. */
  httpsOnly: boolean | null
}

export type DomainView = {
  /** The registrable domain (public suffix list). */
  name: string
  /**
   * Bought through eigenEnterprise (renewal at the control plane), the company's
   * own DNS, or the free hosted address (plan/hosted-address.md: the cloud writes its records).
   */
  source: 'bought' | 'connected' | 'hosted'
  /** Bought only: the control plane's state, its error, renewal date and switch; null for connected. */
  bought: Omit<BoughtDomain, 'name'> | null
  hosts: HostView[]
}

/**
 * One source of the view that could not be read (the control plane's bought
 * domains, ee's status, the mail domains): the rest is still listed, and this
 * says plainly what is missing — loud, but local.
 */
export type DomainsSourceError = ErrorReport & { source: 'bought' | 'server' | 'mail' }

/**
 * The free `<slug>.eigenenterprise.app` (plan/hosted-address.md §1) and how far
 * it is in use. mail: unused (not a mail domain yet), verifying (added, Amazon
 * not done), ready (mail goes out). site: live (siteHost is the company
 * website), waiting (ee has not applied it yet), own_domain (the company
 * website is on a domain the owner connected — that always wins, H5).
 */
export type HostedAddressView = HostedAddress & {
  mail: 'unused' | 'verifying' | 'ready'
  site: 'live' | 'waiting' | 'own_domain'
}

export type DomainsList = {
  /** False when this copy runs without ee: no web hosts, only what the other stores know. */
  managed: boolean
  reason: string | null
  domains: DomainView[]
  /** The free hosted address; null when the company has none (self-hosted, adopted, or not under ee). */
  hosted: HostedAddressView | null
  /** The apps a hostname can show (ee's app workloads), for the "Shows" picker. */
  apps: string[]
  /** Sources that failed; empty when everything was read. */
  errors: DomainsSourceError[]
}

/** What `domains.use_hosted_address` answers (plan/hosted-address.md H4). */
export type HostedAddressUse = {
  mailDomain: string
  siteHost: string
  added: boolean
  mail: 'verifying' | 'ready'
  sender: string | null
  message: string
}
