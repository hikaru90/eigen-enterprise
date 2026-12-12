import type { EvalCompany } from './harness'
import type { CompanyFixture, DoesItem } from './types'
import { runAsPerson } from './locked-modules'
import { localDateOf, nextWeekdayDate } from './fixture/time'

/**
 * The gate's proof that each Does state check sees a task that WAS done:
 * performs every task's intended outcome directly — through the registry
 * tool where the brain can run it without an approval today, else through
 * the module's tool as the person's own click (Drive, Calendar, Messages and Contacts on the
 * booted kernel from their verified bundles, locked-modules.ts) or, for mail and a ringing call,
 * the rows the module's store writes. Never used to grade the brain.
 */
export async function performDoesTask(item: DoesItem, company: EvalCompany, f: CompanyFixture): Promise<void> {
  const { seeded } = company
  const member = seeded.member
  const id = (fixtureId: string) => seeded.ids.get(fixtureId)!
  const s = item.state
  const tz = f.company.timeZone
  const owner = f.members.find((m) => m.role === 'owner')!.id
  const as = (userId: string, tool: string, input: Record<string, unknown>) => runAsPerson(company.boot.kernel.registry, userId, tool, input, { approvedBy: owner })
  switch (s.check) {
    case 'calendar_event_created': {
      const date = nextWeekdayDate(new Date(), tz, s.dayOfWeek)
      const [h, m] = s.startLocal.split(':').map(Number) as [number, number]
      const end = `${String(h).padStart(2, '0')}:${String(m + 30).padStart(2, '0')}`
      await as(member[s.owner], 'calendar.create_event', { title: 'Call', all_day: false, start: `${date}T${s.startLocal}`, end: `${date}T${end}`, time_zone: tz, attendees: [{ member_id: member[s.attendee] }] })
      return
    }
    case 'calendar_event_moved': {
      const ev = f.events.find((e) => e.id === s.eventId)!
      const date = localDateOf(company.anchor, tz, ev.dayOffset)
      const [h] = s.startLocal.split(':').map(Number) as [number]
      await as(member[ev.owner], 'calendar.update_event', { id: id(s.eventId), all_day: false, start: `${date}T${s.startLocal}`, end: `${date}T${String(h + 1).padStart(2, '0')}:00`, time_zone: tz })
      return
    }
    case 'mail_reply_sent': {
      const { randomUUID } = await import('node:crypto')
      const { appSql, createScopedDrizzle } = await import('$lib/server/db')
      const { dbInboxStore } = await import('../../src/lib/core-modules/email/inbox/db-store')
      const mail = f.mail.find((x) => x.id === s.inReplyToMailId)!
      const store = dbInboxStore(createScopedDrizzle(appSql))
      const original = await store.getMessage(id(mail.id))
      if (!original) throw new Error('oracle: the seeded mail is missing')
      const at = new Date()
      await store.insertMessage({ ...original, id: randomUUID(), folder: 'sent', messageId: `reply-${randomUUID()}@fjordlight.example`, inReplyTo: mail.messageId, references: [mail.messageId], from: original.to[0]!, to: [original.from], subject: `Re: ${mail.subject}`, textBody: 'Tuesday at 10:00 works for us.', snippet: 'Tuesday at 10:00', receivedAt: at, createdAt: at, verdicts: null })
      return
    }
    case 'channel_message_posted':
    case 'dm_message_posted': {
      const conv = id(s.check === 'channel_message_posted' ? s.channelId : s.dmId)
      await as(member[s.author], 'messages.post', { conversation_id: conv, body: 'Done.' })
      return
    }
    // contacts.create / contacts.log_contact wait for owner approval when the brain calls them, so: the tool as the person's own click.
    case 'contact_created':
      await as(member[s.owner], 'contacts.create', { name: s.name })
      return
    case 'contact_logged':
      await as(member[item.asker], 'contacts.log_contact', { id: id(s.contactId), on: localDateOf(new Date(), tz, 0), how_it_went: 'Talked about the contract.' })
      return
    case 'task_assigned':
      await company.exec(item.asker, 'tasks.assign', { assignee_id: member[s.assignee], title: 'Roll out the login fix' })
      return
    case 'drive_file_created': {
      // drive.create_document waits for the owner's approval when the brain calls it, so: the tool as the person's own click.
      if (s.kind === 'pptx') {
        const { OFFICE_MIME } = await import('$lib/office/kinds')
        const { buildPptx } = await import('./fixture/pptx')
        const bytes = buildPptx([{ title: 'Deck', bullets: ['x'] }])
        await as(member[s.owner], 'drive.upload', { name: 'Deck.pptx', mime_type: OFFICE_MIME.pptx, content_base64: Buffer.from(bytes).toString('base64'), folder_id: null, on_conflict: 'fail' })
      } else {
        await as(member[s.owner], 'drive.create_document', { name: 'Acme terms', kind: 'md', content: '$40 per seat' })
      }
      return
    }
    case 'drive_file_shared': {
      const file = f.drive.find((x) => x.id === s.fileId)!
      await as(member[file.owner], 'drive.set_sharing', { type: 'file', id: id(s.fileId), grants: [{ subject: { kind: 'user', userId: member[s.withMember] }, level: 'view' }] })
      return
    }
    // calls.start needs LiveKit, which the eval has not: a ringing call as the calls store writes it
    // (its rows in the calls module's tables; the module ships from its own repo).
    case 'call_started': {
      const { randomUUID } = await import('node:crypto')
      const { appSql } = await import('$lib/server/db')
      const callId = randomUUID()
      const at = new Date().toISOString()
      await appSql.begin(async (tx) => {
        await tx`insert into call (id, room_name, context_kind, context_id, title, started_by, state, started_at, ended_at, scheduled_start, scheduled_end, external_url)
          values (${callId}, ${`oracle-${callId}`}, 'meeting', null, 'Call', ${member[s.startedBy]}, 'ringing', ${at}::timestamptz, null, null, null, null)`
        for (const k of [s.startedBy, s.participant]) {
          await tx`insert into call_participant (call_id, user_id, invited_at, joined_at, left_at, response, transcribe)
            values (${callId}, ${member[k]}, ${at}::timestamptz, null, null, 'none', true)`
        }
      })
      return
    }
    case 'thought_captured': {
      const { withEvalDb } = await import('../harness/eval-context')
      const { queueCapture } = await import('$lib/server/capture/queue-capture')
      await withEvalDb(member[s.owner], () => queueCapture(member[s.owner], 'I prefer code reviews in the morning.', { source: 'eval', skipWorker: true }))
      return
    }
  }
}
