import { simpleParser } from 'mailparser'
import { describe, expect, it } from 'vitest'
import { calendarIcs, composeEml, contactVcard, foldLine, type IcsEvent } from './formats'

const event = (over: Partial<IcsEvent> = {}): IcsEvent => ({
  id: 'e1',
  title: 'Board meeting',
  notes: 'Agenda; budget, hires',
  location: 'Room 1',
  startsAt: new Date('2026-12-01T09:00:00Z'),
  endsAt: new Date('2026-12-01T10:00:00Z'),
  timeZone: 'Europe/Berlin',
  allDay: false,
  visibility: 'company',
  status: 'confirmed',
  rrule: null,
  exdates: [],
  recurrenceId: null,
  originalStart: null,
  createdAt: new Date('2026-11-01T00:00:00Z'),
  updatedAt: new Date('2026-11-02T00:00:00Z'),
  attendees: [{ name: 'Ada', email: 'Ada@Acme.test', role: 'required', rsvp: 'accepted' }],
  ...over,
})

describe('calendarIcs', () => {
  it('writes a company event with its content and guests (RFC 5545, CRLF)', () => {
    const ics = calendarIcs('ada@acme.test', [event()], new Date('2026-12-09T00:00:00Z')).replace(/\r\n /g, '')
    expect(ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n')).toBe(true)
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true)
    expect(ics).toContain('UID:e1@eigenenterprise\r\n')
    expect(ics).toContain('DTSTART:20261201T090000Z\r\n')
    expect(ics).toContain('SUMMARY:Board meeting\r\n')
    expect(ics).toContain('DESCRIPTION:Agenda\\; budget\\, hires\r\n')
    expect(ics).toContain('ATTENDEE;CN="Ada";ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED:mailto:ada@acme.test')
  })

  it('keeps only the times of a busy or private event', () => {
    for (const visibility of ['busy', 'private'] as const) {
      const ics = calendarIcs('x', [event({ visibility, title: 'Doctor', notes: 'secret', location: 'Clinic' })], new Date())
      expect(ics).toContain('DTSTART:20261201T090000Z')
      expect(ics).toContain('CLASS:PRIVATE')
      expect(ics).not.toMatch(/Doctor|secret|Clinic|ATTENDEE|SUMMARY|DESCRIPTION|LOCATION/)
    }
  })

  it('writes all-day dates in the event zone, recurrence, exceptions and overrides', () => {
    const ics = calendarIcs(
      'x',
      [
        event({ allDay: true, startsAt: new Date('2026-11-30T23:00:00Z'), endsAt: new Date('2026-12-01T23:00:00Z'), rrule: 'FREQ=WEEKLY', exdates: [new Date('2026-12-07T23:00:00Z')] }),
        event({ id: 'e2', recurrenceId: 'e1', originalStart: new Date('2026-12-14T23:00:00Z'), allDay: true, startsAt: new Date('2026-12-15T23:00:00Z'), endsAt: new Date('2026-12-16T23:00:00Z') }),
      ],
      new Date(),
    )
    expect(ics).toContain('DTSTART;VALUE=DATE:20261201')
    expect(ics).toContain('RRULE:FREQ=WEEKLY')
    expect(ics).toContain('EXDATE;VALUE=DATE:20261208')
    expect(ics.match(/UID:e1@eigenenterprise/g)).toHaveLength(2)
    expect(ics).toContain('RECURRENCE-ID;VALUE=DATE:20261215')
  })
})

describe('foldLine', () => {
  it('folds at 75 octets without splitting a character', () => {
    const line = `SUMMARY:${'ä'.repeat(60)}`
    const folded = foldLine(line)
    for (const l of folded.split('\r\n')) expect(new TextEncoder().encode(l).byteLength).toBeLessThanOrEqual(75)
    expect(folded.replace(/\r\n /g, '')).toBe(line)
  })
})

describe('contactVcard', () => {
  it('writes a vCard 4.0 with channels, tags and notes', () => {
    const v = contactVcard({
      id: '0b8c',
      name: 'Grace Hopper',
      organisation: 'Navy',
      title: 'Rear Admiral',
      channels: [
        { type: 'email', value: 'grace@navy.test' },
        { type: 'phone', value: '+1 555 0100' },
        { type: 'website', value: 'https://navy.test' },
        { type: 'linkedin', value: 'https://linkedin.com/in/grace' },
      ],
      tags: ['cobol', 'vip'],
      metHow: 'Conference',
      whyRelevant: null,
      nextStep: 'Send paper',
      updatedAt: new Date('2026-11-02T00:00:00Z'),
    })
    expect(v.split('\r\n').slice(0, 4)).toEqual(['BEGIN:VCARD', 'VERSION:4.0', 'UID:urn:uuid:0b8c', 'FN:Grace Hopper'])
    expect(v).toContain('EMAIL:grace@navy.test\r\n')
    expect(v).toContain('TEL;VALUE=uri:tel:+15550100\r\n')
    expect(v).toContain('URL:https://navy.test\r\n')
    expect(v).toContain('CATEGORIES:cobol,vip\r\n')
    expect(v).toContain('NOTE:Met: Conference\\nNext step: Send paper\r\n')
    expect(v.endsWith('END:VCARD\r\n')).toBe(true)
  })
})

describe('composeEml', () => {
  it('rebuilds a sent mail that any mail parser reads back', async () => {
    const eml = composeEml({
      messageId: 'abc@acme.test',
      inReplyTo: null,
      references: ['r1@x.test'],
      from: { name: 'Acme Sales', address: 'sales@acme.test' },
      to: [{ name: 'Jörg', address: 'joerg@kunde.test' }],
      cc: [],
      bcc: [],
      subject: 'Angebot für Sie',
      date: new Date('2026-12-01T09:00:00Z'),
      textBody: 'Hallo Jörg',
      htmlBody: '<p>Hallo Jörg</p>',
    })
    const m = await simpleParser(eml)
    expect(m.subject).toBe('Angebot für Sie')
    expect(m.messageId).toBe('<abc@acme.test>')
    expect(m.from?.value[0]).toMatchObject({ name: 'Acme Sales', address: 'sales@acme.test' })
    expect(m.text?.trim()).toBe('Hallo Jörg')
    expect(m.html).toContain('<p>Hallo Jörg</p>')
    expect(m.date?.toISOString()).toBe('2026-12-01T09:00:00.000Z')
  })
})
