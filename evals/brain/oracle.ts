import type { EvalCompany } from './harness'
import type { CompanyFixture, DoesItem } from './types'
import { notPorted } from './locked-modules'

/**
 * The gate's proof that each Does state check sees a task that WAS done:
 * performs every task's intended outcome directly — through the registry
 * tool where the brain can run it without an approval today, else through
 * the module's tool as the person (Drive, from its verified bundle) or, for mail, the store the
 * service writes. Calendar, Messages, Contacts and Calls ship from their own repos and are not
 * ported yet: their checks fail loud (locked-modules.ts). Never used to grade the brain.
 */
export async function performDoesTask(item: DoesItem, company: EvalCompany, f: CompanyFixture): Promise<void> {
  const { seeded } = company
  const member = seeded.member
  const id = (fixtureId: string) => seeded.ids.get(fixtureId)!
  const s = item.state
  switch (s.check) {
    case 'calendar_event_created':
      return notPorted('calendar', `the oracle for ${s.check}`)
    case 'calendar_event_moved':
      return notPorted('calendar', `the oracle for ${s.check}`)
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
    case 'dm_message_posted':
      return notPorted('messages', `the oracle for ${s.check}`)
    case 'contact_created':
    case 'contact_logged':
      return notPorted('contacts', `the oracle for ${s.check}`)
    case 'task_assigned':
      await company.exec(item.asker, 'tasks.assign', { assignee_id: member[s.assignee], title: 'Roll out the login fix' })
      return
    case 'drive_file_created': {
      // Drive's tools from its verified bundle, run as the owner (drive.create_document waits for the
      // owner's approval when the brain calls it, so: the tool as the person's own click).
      const { driveBundle } = await import('./locked-modules')
      const drive = await driveBundle()
      if (s.kind === 'pptx') {
        const { OFFICE_MIME } = await import('$lib/office/kinds')
        const { buildPptx } = await import('./fixture/pptx')
        const bytes = buildPptx([{ title: 'Deck', bullets: ['x'] }])
        await drive.call('drive.upload', member[s.owner], { name: 'Deck.pptx', mime_type: OFFICE_MIME.pptx, content_base64: Buffer.from(bytes).toString('base64'), folder_id: null, on_conflict: 'fail' })
      } else {
        await drive.call('drive.create_document', member[s.owner], { name: 'Acme terms', kind: 'md', content: '$40 per seat' })
      }
      return
    }
    case 'drive_file_shared': {
      const { driveBundle } = await import('./locked-modules')
      const file = f.drive.find((x) => x.id === s.fileId)!
      await (await driveBundle()).call('drive.set_sharing', member[file.owner], { type: 'file', id: id(s.fileId), grants: [{ subject: { kind: 'user', userId: member[s.withMember] }, level: 'view' }] })
      return
    }
    case 'call_started':
      return notPorted('calls', `the oracle for ${s.check}`)
    case 'thought_captured': {
      const { withEvalDb } = await import('../harness/eval-context')
      const { queueCapture } = await import('$lib/server/capture/queue-capture')
      await withEvalDb(member[s.owner], () => queueCapture(member[s.owner], 'I prefer code reviews in the morning.', { source: 'eval', skipWorker: true }))
      return
    }
  }
}
