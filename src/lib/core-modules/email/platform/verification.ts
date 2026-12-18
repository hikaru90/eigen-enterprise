import { fact, wordFact, wordFacts, type StoredFact } from '$lib/i18n/stored-fact'
import type { DomainIdentityInfo } from '../owlery/ses'

/**
 * The domain verification state machine (ported from Owlery's
 * refreshDomainVerification): one SES identity read + one DMARC lookup in, the
 * next stored state out. Pure, so every transition is unit-tested.
 *
 *   NOT_STARTED/PENDING ──DNS found──▶ SUCCESS (ready to send)
 *         │                              │ (keeps checking until DKIM and MAIL FROM are SUCCESS too)
 *         └──72h without records──▶ FAILED (stops checking; "Re-check" restarts)
 */

export type DomainVerificationState = {
  status: string
  dkimStatus: string
  mailFromStatus: string
  dmarcAdded: boolean
  isVerifying: boolean
  errorMessage: string | null
  /** The same problems as stored facts (worded at read time in the reader's language); null = none. */
  errorFacts: StoredFact[] | null
  lastCheckedAt: Date | null
}

const ERROR_FACTS: Record<string, StoredFact> = {
  HOST_NOT_FOUND: fact('email_domain_err_host_not_found'),
  INVALID_VALUE: fact('email_domain_err_invalid_value'),
  DNS_SERVER_ERROR: fact('email_domain_err_dns_server'),
  TYPE_NOT_FOUND: fact('email_domain_err_type_not_found'),
  SERVICE_ERROR: fact('email_domain_err_service'),
}

/** An SES verification error type as a stored fact, worded in the reader's language. */
export function verificationErrorFact(errorType: string | null, status: string): StoredFact | null {
  if (errorType) return ERROR_FACTS[errorType] ?? fact('email_domain_err_other', { type: errorType.replace(/_/g, ' ').toLowerCase() })
  if (status === 'FAILED') return fact('email_domain_err_failed_72h')
  return null
}

/** The plain-language reason for an SES verification error type (English). */
export function verificationErrorMessage(errorType: string | null, status: string): string | null {
  const f = verificationErrorFact(errorType, status)
  return f ? wordFact(f, 'en') : null
}

/** Ready to send: SES verified the domain. DKIM and MAIL FROM may still be finishing. */
export function isSendable(status: string): boolean {
  return status === 'SUCCESS'
}

export function applyIdentityCheck(
  check: DomainIdentityInfo,
  /** How many DMARC records the registrable domain publishes (more than one means none counts). */
  dmarcRecords: number,
  now: Date,
): DomainVerificationState {
  const status = check.exists ? check.verification : 'NOT_STARTED'
  // Without a MAIL FROM subdomain Amazon uses its own: nothing to wait for there.
  const mailFromDone = check.mailFromDomain === null || check.mailFrom === 'SUCCESS'
  const done = status === 'SUCCESS' && check.dkim === 'SUCCESS' && mailFromDone
  const facts = [
    check.exists ? verificationErrorFact(check.errorType, status) : fact('email_domain_err_unknown_at_amazon'),
    dmarcRecords > 1 ? fact('email_domain_err_dmarc_many', { count: dmarcRecords }) : null,
  ].filter((f): f is StoredFact => f !== null)
  return {
    status,
    dkimStatus: check.dkim,
    mailFromStatus: check.mailFrom,
    dmarcAdded: dmarcRecords === 1,
    // FAILED stops the background checks; a manual re-check starts them again.
    isVerifying: !done && status !== 'FAILED',
    errorMessage: facts.length ? wordFacts(facts, 'en') : null,
    errorFacts: facts.length ? facts : null,
    lastCheckedAt: now,
  }
}

/** Background re-check cadence: every minute in the first hour after adding, then every 10 minutes. */
export function dueForCheck(
  d: { isVerifying: boolean; lastCheckedAt: Date | null; createdAt: Date },
  now: Date,
): boolean {
  if (!d.isVerifying) return false
  if (!d.lastCheckedAt) return true
  const age = now.getTime() - d.createdAt.getTime()
  const interval = age < 3_600_000 ? 60_000 : 600_000
  return now.getTime() - d.lastCheckedAt.getTime() >= interval
}
