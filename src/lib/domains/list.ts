import type { BoughtDomain } from '$lib/domains/contract'
import type { ErrorReport } from '$lib/errors/agent-report'
import type { Shows } from '$lib/server/domains/targets'
import type { EeCertificate } from '$lib/server/ee/client'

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
}

export type DomainView = {
  /** The registrable domain (public suffix list). */
  name: string
  /** Bought through eigenEnterprise (renewal at the control plane) or the company's own DNS. */
  source: 'bought' | 'connected'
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

export type DomainsList = {
  /** False when this copy runs without ee: no web hosts, only what the other stores know. */
  managed: boolean
  reason: string | null
  domains: DomainView[]
  /** The apps a hostname can show (ee's app workloads), for the "Shows" picker. */
  apps: string[]
  /** Sources that failed; empty when everything was read. */
  errors: DomainsSourceError[]
}
