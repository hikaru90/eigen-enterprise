import { simpleParser } from 'mailparser'
import { calendarIcs, composeEml, contactVcard, type EmlPerson, type IcsEvent, type VcfContact } from './formats'
import { safeSegment } from './paths'

/**
 * The export's open-standard copies (plan/phase-export.md §3), next to `data/`:
 *
 * - `mail/<mailbox>/<folder>/<received>_<id>.eml`: every message of every
 *   shared mailbox. Received mail is its original raw MIME from the inbound
 *   bucket (with its attachments); mail sent from here is rebuilt from its
 *   stored headers and bodies (no raw copy, so no attachments are kept).
 * - `mail/<mailbox>/attachments/<attachment id>/<file name>`: each received
 *   attachment's original bytes, taken out of the raw mail and proven by the
 *   md5 the inbox stored. `mail/index.jsonl` links every message row and
 *   attachment row (by id, as in `data/`) to its paths.
 * - `calendar/<member>.ics`: one calendar per member, company-visible events
 *   only (a busy or private event is its owner's and left out, counted).
 * - `contacts/contacts.vcf`: every contact as a vCard 4.0.
 *
 * Personal mailboxes are their member's: no .eml, no attachments (their rows
 * are not in `data/` either). Messages are read one at a time, so a big
 * mailbox never sits in memory.
 */

export type StandardEntry = { path: string; open(): AsyncIterable<Uint8Array>; store?: boolean }

export type StdMailbox = { id: string; kind: 'personal' | 'shared'; address: string | null; displayName: string | null }

export type StdMessage = {
  id: string
  folder: string
  receivedAt: Date
  messageId: string | null
  inReplyTo: string | null
  references: string[]
  from: EmlPerson
  to: EmlPerson[]
  cc: EmlPerson[]
  bcc: EmlPerson[]
  subject: string
  textBody: string | null
  htmlBody: string | null
  rawS3Key: string | null
}

export type StdAttachment = { id: string; partIndex: number; filename: string | null; checksum: string; blocked: boolean }

export type StdCalendar = { ownerId: string; label: string }

export type StandardSource = {
  mailboxes(): Promise<StdMailbox[]>
  /** A mailbox's messages in batches (received order). */
  messages(mailboxId: string): AsyncIterable<StdMessage[]>
  attachments(messageId: string): Promise<StdAttachment[]>
  /** The raw MIME of a received mail from the inbound bucket. Throws when it is gone. */
  raw(key: string): Promise<Uint8Array>
  calendars(): Promise<StdCalendar[]>
  events(ownerId: string): Promise<IcsEvent[]>
  /** Every contact in batches. */
  contacts(): AsyncIterable<VcfContact[]>
  now(): Date
}

export type StandardReport = {
  mailboxes: { id: string; path: string; messages: number; attachments: number }[]
  personalMailboxesLeftOut: number
  /** Blocked attachments (Amazon found a virus): listed in data/, not taken out of the raw mail. */
  blockedAttachments: number
  calendars: number
  events: number
  privateEvents: number
  contacts: number
}

const enc = new TextEncoder()
const once = (bytes: Uint8Array) =>
  async function* () {
    yield bytes
  }
const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')

export function emptyStandardReport(): StandardReport {
  return { mailboxes: [], personalMailboxesLeftOut: 0, blockedAttachments: 0, calendars: 0, events: 0, privateEvents: 0, contacts: 0 }
}

/** Unique, safe directory names (two mailboxes or members with one label get " (2)"). */
function uniqueNamer() {
  const taken = new Set<string>()
  return (label: string) => {
    const base = safeSegment(label)
    let name = base
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} (${n})`
    taken.add(name.toLowerCase())
    return name
  }
}

export async function* standardExportFiles(src: StandardSource, report: StandardReport): AsyncIterable<StandardEntry> {
  yield* mail(src, report)
  yield* calendars(src, report)
  yield* contacts(src, report)
}

async function* mail(src: StandardSource, report: StandardReport): AsyncIterable<StandardEntry> {
  const name = uniqueNamer()
  let index = ''
  for (const mb of await src.mailboxes()) {
    if (mb.kind !== 'shared') {
      report.personalMailboxesLeftOut += 1
      continue
    }
    const dir = `mail/${name(mb.address ?? mb.displayName ?? mb.id)}`
    const r = { id: mb.id, path: dir, messages: 0, attachments: 0 }
    report.mailboxes.push(r)
    for await (const batch of src.messages(mb.id)) {
      for (const m of batch) {
        const eml = `${dir}/${safeSegment(m.folder)}/${stamp(m.receivedAt)}_${m.id}.eml`
        const links: { id: string; path: string }[] = []
        if (m.rawS3Key === null) {
          yield { path: eml, open: once(enc.encode(composeEml({ ...m, date: m.receivedAt }))) }
        } else {
          const raw = await src.raw(m.rawS3Key)
          yield { path: eml, open: once(raw) }
          const atts = await src.attachments(m.id)
          if (atts.length) {
            const parsed = await simpleParser(Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength))
            for (const a of atts) {
              if (a.blocked) {
                report.blockedAttachments += 1
                continue
              }
              const part = parsed.attachments[a.partIndex]
              if (!part || part.checksum !== a.checksum) {
                throw new Error(`company export: attachment ${a.id} is not part ${a.partIndex} of the raw mail of ${m.id}`)
              }
              const path = `${dir}/attachments/${a.id}/${safeSegment(a.filename ?? `attachment-${a.partIndex}`)}`
              yield { path, open: once(new Uint8Array(part.content)), store: true }
              links.push({ id: a.id, path })
              r.attachments += 1
            }
          }
        }
        r.messages += 1
        index += JSON.stringify({ message_id: m.id, mailbox_id: mb.id, eml, attachments: links }) + '\n'
      }
    }
  }
  if (report.mailboxes.length) yield { path: 'mail/index.jsonl', open: once(enc.encode(index)) }
}

async function* calendars(src: StandardSource, report: StandardReport): AsyncIterable<StandardEntry> {
  const name = uniqueNamer()
  for (const cal of await src.calendars()) {
    const all = await src.events(cal.ownerId)
    // A busy or private event is its owner's (rules.ts): left out of the .ics too, only counted.
    const events = all.filter((e) => e.visibility === 'company')
    report.privateEvents += all.length - events.length
    if (!events.length) continue
    report.calendars += 1
    report.events += events.length
    yield { path: `calendar/${name(cal.label)}.ics`, open: once(enc.encode(calendarIcs(cal.label, events, src.now()))) }
  }
}

async function* contacts(src: StandardSource, report: StandardReport): AsyncIterable<StandardEntry> {
  const chunks = async function* () {
    for await (const batch of src.contacts()) {
      report.contacts += batch.length
      if (batch.length) yield enc.encode(batch.map(contactVcard).join(''))
    }
  }
  // Streamed straight into the archive; an empty file is still written (it says: no contacts).
  yield { path: 'contacts/contacts.vcf', open: chunks }
}
