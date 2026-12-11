/**
 * The DNS records a hostname needs, computed from what it is used for
 * (structure, no model): web → A/AAAA to the box, managed claim → the
 * control plane's `_ee-verify.<host>` TXT, calls → A, mail → the email
 * module's own `dnsRecords()` mapped in through `fromMailRecords`.
 */

// The record shapes are this module's published wire format (published/domains.ts): domains.list answers them.
import type { ExpectedRecord } from '../published/domains'
export type { ExpectedRecord, ObservedRecord, ObservedStatus, RecordType } from '../published/domains'

/** Lowercase, no trailing dot; empty is refused. */
export function normalizeName(host: string): string {
  const name = host.trim().toLowerCase().replace(/\.$/, '')
  if (!name) throw new Error('A DNS record needs a host name; got an empty one.')
  return name
}

function required(value: string, what: string): string {
  if (!value.trim()) throw new Error(`A DNS record needs ${what}; got an empty one.`)
  return value.trim()
}

/** A (and AAAA when the box has public IPv6) on the host, pointing at the box. */
export function webRecords(input: {
  host: string
  ipv4: string
  ipv6: string | null
}): ExpectedRecord[] {
  const name = normalizeName(input.host)
  const records: ExpectedRecord[] = [
    { name, type: 'A', value: required(input.ipv4, 'an IPv4 address'), purpose: 'web' },
  ]
  if (input.ipv6 !== null) {
    records.push({
      name,
      type: 'AAAA',
      value: required(input.ipv6, 'an IPv6 address'),
      purpose: 'web',
    })
  }
  return records
}

/** Managed boxes: the `_ee-verify.<host>` TXT = the company's token, exactly what the control plane verifies. */
export function claimRecord(input: { host: string; token: string }): ExpectedRecord {
  return {
    name: `_ee-verify.${normalizeName(input.host)}`,
    type: 'TXT',
    value: required(input.token, 'a claim token'),
    purpose: 'claim',
  }
}

/** Calls (rtc.<host>): an A record pointing at the box. */
export function callsRecords(input: { host: string; ipv4: string }): ExpectedRecord[] {
  return [
    {
      name: normalizeName(input.host),
      type: 'A',
      value: required(input.ipv4, 'an IPv4 address'),
      purpose: 'calls',
    },
  ]
}

/** The fields of the email platform's `DnsRecord` this adapter reads: port email.mail-domains' shape. */
export type { MailRecordInput } from 'eigen-sdk/official'
import type { MailRecordInput } from 'eigen-sdk/official'

/**
 * Mail records as expected records. A record whose value ee does not know (a
 * DKIM key published outside ee; Amazon never shows its public half) has
 * nothing to compare against and is left out; its status stays the email
 * module's (SES verification).
 */
export function fromMailRecords(records: readonly MailRecordInput[]): ExpectedRecord[] {
  const out: ExpectedRecord[] = []
  for (const r of records) {
    if (r.value === null) continue
    const record: ExpectedRecord = {
      name: normalizeName(r.name),
      type: r.type,
      value: r.value,
      purpose: `mail_${r.purpose}`,
    }
    if (r.type === 'MX' && r.priority !== null) record.priority = r.priority
    out.push(record)
  }
  return out
}
