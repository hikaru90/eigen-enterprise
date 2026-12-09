/**
 * Open standard formats for the company export (plan/phase-export.md §3), next
 * to the JSON Lines: mail as RFC 5322 `.eml`, calendars as RFC 5545 `.ics`,
 * contacts as RFC 6350 vCard 4.0. Pure: rows in, text out. Privacy is decided
 * by the caller (standard.ts) before a row gets here, except for calendar
 * events, whose private ones keep their times (metadata) and nothing else.
 */

const CRLF = '\r\n'

/** Folds a content line at 75 octets (RFC 5545 §3.1, RFC 6350 §3.2), never inside a UTF-8 character. */
export function foldLine(line: string): string {
  const enc = new TextEncoder()
  if (enc.encode(line).byteLength <= 75) return line
  const parts: string[] = []
  let cur = ''
  let curBytes = 0
  for (const ch of line) {
    const b = enc.encode(ch).byteLength
    const limit = parts.length === 0 ? 75 : 74 // continuation lines start with one space
    if (curBytes + b > limit) {
      parts.push(cur)
      cur = ''
      curBytes = 0
    }
    cur += ch
    curBytes += b
  }
  parts.push(cur)
  return parts.join(`${CRLF} `)
}

/** TEXT value escaping shared by iCalendar and vCard. */
export function escapeText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')
}

const lines = (ls: string[]) => ls.map(foldLine).join(CRLF) + CRLF

/** `20261119T140000Z` */
function utc(d: Date): string {
  if (Number.isNaN(d.getTime())) throw new Error('company export: not a time')
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
}

/** `20261119`: the calendar date of `d` in `timeZone`. */
function dateIn(d: Date, timeZone: string): string {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d)
  const get = (t: string) => p.find((x) => x.type === t)!.value
  return `${get('year')}${get('month')}${get('day')}`
}

// --- iCalendar -----------------------------------------------------------------

export type IcsAttendee = { name: string | null; email: string | null; role: string; rsvp: string }

export type IcsEvent = {
  id: string
  title: string | null
  notes: string | null
  location: string | null
  startsAt: Date
  endsAt: Date
  timeZone: string
  allDay: boolean
  /** 'company' = content exported; 'busy' | 'private' = the owner's: times only. */
  visibility: 'company' | 'busy' | 'private'
  status: 'confirmed' | 'tentative' | 'cancelled'
  rrule: string | null
  exdates: Date[]
  /** Set on an override of one occurrence: the series' event id and the occurrence it replaces. */
  recurrenceId: string | null
  originalStart: Date | null
  createdAt: Date
  updatedAt: Date
  attendees: IcsAttendee[]
}

const PARTSTAT: Record<string, string> = { needs_action: 'NEEDS-ACTION', accepted: 'ACCEPTED', declined: 'DECLINED', tentative: 'TENTATIVE' }
const uidOf = (id: string) => `${id}@eigenenterprise`
const param = (v: string) => `"${v.replace(/["\r\n]/g, '')}"`

function when(name: string, d: Date, e: IcsEvent): string {
  return e.allDay ? `${name};VALUE=DATE:${dateIn(d, e.timeZone)}` : `${name}:${utc(d)}`
}

/** One VCALENDAR with every event of one member's calendar. A busy/private event keeps its times, no title, notes, place or guests. */
export function calendarIcs(name: string, events: IcsEvent[], stamp: Date): string {
  const out = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//eigenEnterprise//Company export//EN', 'CALSCALE:GREGORIAN', `X-WR-CALNAME:${escapeText(name)}`]
  for (const e of events) {
    const open = e.visibility === 'company'
    out.push('BEGIN:VEVENT', `UID:${uidOf(e.recurrenceId ?? e.id)}`, `DTSTAMP:${utc(stamp)}`, when('DTSTART', e.startsAt, e), when('DTEND', e.endsAt, e))
    if (e.recurrenceId && e.originalStart) out.push(when('RECURRENCE-ID', e.originalStart, e))
    out.push(`CREATED:${utc(e.createdAt)}`, `LAST-MODIFIED:${utc(e.updatedAt)}`, `STATUS:${e.status.toUpperCase()}`)
    if (e.rrule) out.push(`RRULE:${e.rrule.replace(/^RRULE:/i, '')}`)
    for (const x of e.exdates) out.push(when('EXDATE', new Date(x), e))
    if (open) {
      out.push('CLASS:PUBLIC')
      if (e.title) out.push(`SUMMARY:${escapeText(e.title)}`)
      if (e.notes) out.push(`DESCRIPTION:${escapeText(e.notes)}`)
      if (e.location) out.push(`LOCATION:${escapeText(e.location)}`)
      for (const a of e.attendees) {
        if (!a.email) continue
        const cn = a.name ? `;CN=${param(a.name)}` : ''
        const role = a.role === 'optional' ? 'OPT-PARTICIPANT' : 'REQ-PARTICIPANT'
        out.push(`ATTENDEE${cn};ROLE=${role};PARTSTAT=${PARTSTAT[a.rsvp] ?? 'NEEDS-ACTION'}:mailto:${a.email.trim().toLowerCase()}`)
      }
    } else {
      out.push('CLASS:PRIVATE', 'TRANSP:OPAQUE')
    }
    out.push('END:VEVENT')
  }
  out.push('END:VCALENDAR')
  return lines(out)
}

// --- vCard 4.0 -----------------------------------------------------------------

export type VcfContact = {
  id: string
  name: string
  organisation: string | null
  title: string | null
  channels: { type: string; value: string }[]
  tags: string[]
  metHow: string | null
  whyRelevant: string | null
  nextStep: string | null
  updatedAt: Date
}

/** One vCard 4.0 per contact (concatenated into one .vcf by the caller). */
export function contactVcard(c: VcfContact): string {
  const out = ['BEGIN:VCARD', 'VERSION:4.0', `UID:urn:uuid:${c.id}`, `FN:${escapeText(c.name)}`]
  if (c.organisation) out.push(`ORG:${escapeText(c.organisation)}`)
  if (c.title) out.push(`TITLE:${escapeText(c.title)}`)
  for (const ch of c.channels) {
    const v = ch.value.trim()
    if (!v) continue
    if (ch.type === 'email') out.push(`EMAIL:${escapeText(v)}`)
    else if (ch.type === 'phone') out.push(`TEL;VALUE=uri:tel:${v.replace(/\s+/g, '')}`)
    else if (ch.type === 'website') out.push(`URL:${v}`)
    else if (ch.type === 'linkedin') out.push(`X-SOCIALPROFILE;TYPE=linkedin:${v}`)
    else out.push(`NOTE;TYPE=${param(ch.type)}:${escapeText(v)}`)
  }
  if (c.tags.length) out.push(`CATEGORIES:${c.tags.map(escapeText).join(',')}`)
  const note = [
    c.metHow && `Met: ${c.metHow}`,
    c.whyRelevant && `Why relevant: ${c.whyRelevant}`,
    c.nextStep && `Next step: ${c.nextStep}`,
  ].filter(Boolean)
  if (note.length) out.push(`NOTE:${escapeText(note.join('\n'))}`)
  out.push(`REV:${utc(c.updatedAt)}`, 'END:VCARD')
  return lines(out)
}

// --- RFC 5322 mail -------------------------------------------------------------

export type EmlPerson = { name: string | null; address: string }

export type EmlMessage = {
  messageId: string | null
  inReplyTo: string | null
  references: string[]
  from: EmlPerson
  to: EmlPerson[]
  cc: EmlPerson[]
  bcc: EmlPerson[]
  subject: string
  date: Date
  textBody: string | null
  htmlBody: string | null
}

/** RFC 2047 encoded-word when a header value is not plain ASCII. */
function headerText(v: string): string {
   
  if (/^[\x20-\x7e]*$/.test(v)) return v
  return `=?UTF-8?B?${Buffer.from(v, 'utf8').toString('base64')}?=`
}

function person(p: EmlPerson): string {
  if (!p.name) return p.address
   
  const name = /^[\x20-\x7e]*$/.test(p.name) ? `"${p.name.replace(/["\\]/g, '\\$&')}"` : headerText(p.name)
  return `${name} <${p.address}>`
}

const base64Body = (s: string) => (Buffer.from(s, 'utf8').toString('base64').match(/.{1,76}/g) ?? ['']).join(CRLF)
const angle = (id: string) => (id.startsWith('<') ? id : `<${id}>`)

/**
 * A mail this server sent (it keeps no raw copy, so no attachments): rebuilt
 * from its stored headers and bodies. Received mail is exported as its
 * original raw bytes instead (standard.ts). `boundary` is fixed for tests.
 */
export function composeEml(m: EmlMessage, boundary = 'ee-export-alt'): string {
  const h: string[] = [`From: ${person(m.from)}`]
  if (m.to.length) h.push(`To: ${m.to.map(person).join(', ')}`)
  if (m.cc.length) h.push(`Cc: ${m.cc.map(person).join(', ')}`)
  if (m.bcc.length) h.push(`Bcc: ${m.bcc.map(person).join(', ')}`)
  h.push(`Subject: ${headerText(m.subject)}`, `Date: ${m.date.toUTCString().replace('GMT', '+0000')}`)
  if (m.messageId) h.push(`Message-ID: ${angle(m.messageId)}`)
  if (m.inReplyTo) h.push(`In-Reply-To: ${angle(m.inReplyTo)}`)
  if (m.references.length) h.push(`References: ${m.references.map(angle).join(' ')}`)
  h.push('MIME-Version: 1.0')
  const part = (type: string, body: string) =>
    [`Content-Type: ${type}; charset=utf-8`, 'Content-Transfer-Encoding: base64', '', base64Body(body)].join(CRLF)
  if (m.htmlBody !== null && m.textBody !== null) {
    h.push(`Content-Type: multipart/alternative; boundary="${boundary}"`)
    return [...h, '', `--${boundary}`, part('text/plain', m.textBody), `--${boundary}`, part('text/html', m.htmlBody), `--${boundary}--`, ''].join(CRLF)
  }
  const [type, body] = m.htmlBody !== null ? ['text/html', m.htmlBody] : ['text/plain', m.textBody ?? '']
  return [...h, part(type, body), ''].join(CRLF)
}
