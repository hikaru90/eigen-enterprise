import type { IcsEvent } from './formats'
import { simpleParser } from 'mailparser'
import { describe, expect, it } from 'vitest'
import { emptyStandardReport, standardExportFiles, type StandardSource, type StdMessage } from './standard'

const CRLF = '\r\n'
/** A received mail with one attachment, as SES stores it in the inbound bucket. */
const RAW = [
  'From: Kunde <kunde@example.test>',
  'To: sales@acme.test',
  'Subject: Rechnung',
  'Message-ID: <in-1@example.test>',
  'Date: Tue, 01 Dec 2026 09:00:00 +0000',
  'MIME-Version: 1.0',
  'Content-Type: multipart/mixed; boundary="b1"',
  '',
  '--b1',
  'Content-Type: text/plain; charset=utf-8',
  '',
  'Anbei die Rechnung.',
  '--b1',
  'Content-Type: application/pdf; name="rechnung.pdf"',
  'Content-Disposition: attachment; filename="rechnung.pdf"',
  'Content-Transfer-Encoding: base64',
  '',
  Buffer.from('%PDF-1.4 the invoice').toString('base64'),
  '--b1--',
  '',
].join(CRLF)

const msg = (over: Partial<StdMessage>): StdMessage => ({
  id: 'm1',
  folder: 'inbox',
  receivedAt: new Date('2026-12-01T09:00:00Z'),
  messageId: 'in-1@example.test',
  inReplyTo: null,
  references: [],
  from: { name: 'Kunde', address: 'kunde@example.test' },
  to: [{ name: null, address: 'sales@acme.test' }],
  cc: [],
  bcc: [],
  subject: 'Rechnung',
  textBody: 'Anbei die Rechnung.',
  htmlBody: null,
  rawS3Key: 'raw/1',
  ...over,
})

const ev = (id: string, visibility: IcsEvent['visibility'], title: string): IcsEvent => ({
  id, title, notes: null, location: null, visibility,
  startsAt: new Date('2026-12-01T09:00:00Z'), endsAt: new Date('2026-12-01T10:00:00Z'), timeZone: 'UTC', allDay: false,
  status: 'confirmed', rrule: null, exdates: [], recurrenceId: null, originalStart: null,
  createdAt: new Date('2026-11-01T00:00:00Z'), updatedAt: new Date('2026-11-01T00:00:00Z'), attendees: [],
})

async function source(over: Partial<StandardSource> = {}): Promise<StandardSource & { rawReads: string[] }> {
  const checksum = (await simpleParser(RAW)).attachments[0].checksum
  const rawReads: string[] = []
  return {
    rawReads,
    mailboxes: async () => [
      { id: 'mb-shared', kind: 'shared', address: 'sales@acme.test', displayName: 'Sales' },
      { id: 'mb-personal', kind: 'personal', address: 'ada@acme.test', displayName: 'Ada' },
    ],
    messages: async function* (mailboxId) {
      if (mailboxId === 'mb-personal') throw new Error('a personal mailbox was read')
      yield [msg({}), msg({ id: 'm2', folder: 'sent', rawS3Key: null, subject: 'Re: Rechnung', from: { name: null, address: 'sales@acme.test' } })]
    },
    attachments: async (messageId) =>
      messageId === 'm1' ? [{ id: 'att-1', partIndex: 0, filename: 'rechnung.pdf', checksum, blocked: false }] : [],
    raw: async (key) => {
      rawReads.push(key)
      return new TextEncoder().encode(RAW)
    },
    calendars: async () => [{ ownerId: 'u1', label: 'ada@acme.test' }],
    events: async () => [ev('e1', 'company', 'Board'), ev('e2', 'private', 'Doctor')],
    contacts: async function* () {
      yield [{ id: 'c1', name: 'Grace', organisation: null, title: null, channels: [], tags: [], metHow: null, whyRelevant: null, nextStep: null, updatedAt: new Date() }]
    },
    now: () => new Date('2026-12-09T00:00:00Z'),
    ...over,
  }
}

async function collect(src: StandardSource) {
  const report = emptyStandardReport()
  const files = new Map<string, Uint8Array>()
  for await (const e of standardExportFiles(src, report)) {
    const parts: Uint8Array[] = []
    for await (const c of e.open()) parts.push(c)
    files.set(e.path, Buffer.concat(parts))
  }
  return { report, files, text: (p: string) => Buffer.from(files.get(p)!).toString('utf8') }
}

describe('standardExportFiles', () => {
  it('writes received mail as its original raw bytes and takes out each attachment', async () => {
    const { files, text, report } = await collect(await source())
    expect(text('mail/sales@acme.test/inbox/20261201T090000Z_m1.eml')).toBe(RAW)
    expect(text('mail/sales@acme.test/attachments/att-1/rechnung.pdf')).toBe('%PDF-1.4 the invoice')
    expect(report.mailboxes).toEqual([{ id: 'mb-shared', path: 'mail/sales@acme.test', messages: 2, attachments: 1 }])
    const index = text('mail/index.jsonl').trim().split('\n').map((l) => JSON.parse(l))
    expect(index[0]).toEqual({
      message_id: 'm1',
      mailbox_id: 'mb-shared',
      eml: 'mail/sales@acme.test/inbox/20261201T090000Z_m1.eml',
      attachments: [{ id: 'att-1', path: 'mail/sales@acme.test/attachments/att-1/rechnung.pdf' }],
    })
    expect([...files.keys()].some((p) => p.startsWith('mail/ada@acme.test'))).toBe(false)
  })

  it('rebuilds mail sent from here (no raw copy) and never reads the bucket for it', async () => {
    const src = await source()
    const { text } = await collect(src)
    const sent = await simpleParser(text('mail/sales@acme.test/sent/20261201T090000Z_m2.eml'))
    expect(sent.subject).toBe('Re: Rechnung')
    expect(src.rawReads).toEqual(['raw/1'])
  })

  it('leaves personal mailboxes out of every format', async () => {
    const { report, files } = await collect(await source())
    expect(report.personalMailboxesLeftOut).toBe(1)
    for (const p of files.keys()) expect(p.startsWith('mail/ada@acme.test')).toBe(false)
  })

  it('does not take out a blocked attachment, and stops on one that does not match the raw mail', async () => {
    const blocked = await collect(await source({ attachments: async (id) => (id === 'm1' ? [{ id: 'a', partIndex: 0, filename: 'x', checksum: 'x', blocked: true }] : []) }))
    expect(blocked.report.blockedAttachments).toBe(1)
    expect([...blocked.files.keys()].some((p) => p.includes('/attachments/'))).toBe(false)
    await expect(collect(await source({ attachments: async (id) => (id === 'm1' ? [{ id: 'a', partIndex: 0, filename: 'x', checksum: 'nope', blocked: false }] : []) }))).rejects.toThrow(
      /not part 0 of the raw mail/,
    )
  })

  it('writes one .ics per calendar (private events as times only) and one .vcf', async () => {
    const { text, report } = await collect(await source())
    const ics = text('calendar/ada@acme.test.ics')
    expect(ics).toContain('SUMMARY:Board')
    expect(ics).not.toContain('Doctor')
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(2)
    expect(report).toMatchObject({ calendars: 1, events: 2, privateEvents: 1, contacts: 1 })
    expect(text('contacts/contacts.vcf')).toContain('FN:Grace')
  })
})
