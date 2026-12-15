import type { PersonalMail } from '$lib/ports/email'

/**
 * The `email.personal-mail` port Email gives Calendar (plan/calendar.md §7, K4, K7;
 * plan/phase-module-releases.md §11): a member's own mail for the appointment reading, and
 * sending an accepted appointment's invitation from their mailbox. Email is a static core module,
 * so modules/index.ts provides this with providePort. The mail side's refusals (its plain errors)
 * come back as `{ sent: false, reason }`; anything else stays a real failure.
 */
export function personalMailPort(): PersonalMail {
  return {
    async readers(mailboxId) {
      const { inboxDeps } = await import('../../core-modules/email/inbox/live')
      const { mailboxReaders } = await import('../../core-modules/email/inbox/service')
      return mailboxReaders(await inboxDeps(), mailboxId)
    },
    async invitationMail(userId, messageId) {
      const { inboxDeps } = await import('../../core-modules/email/inbox/live')
      const { getMessage, readableMailbox } = await import('../../core-modules/email/inbox/service')
      const { InboxError } = await import('../../core-modules/email/inbox/errors')
      const deps = await inboxDeps()
      try {
        const message = await getMessage(deps, userId, messageId)
        const box = await readableMailbox(deps, userId, message.mailboxId)
        return {
          messageId: message.id,
          folder: message.folder,
          mailbox: { id: box.id, kind: box.kind, addresses: [box.address, ...box.aliases].map((a) => a.toLowerCase()) },
        }
      } catch (err) {
        if (err instanceof InboxError && err.code === 'not_found') return null
        throw err
      }
    },
    async calendarParts(userId, messageId) {
      const { downloadDeps } = await import('../../core-modules/email/inbox/live')
      const { downloadAttachment } = await import('../../core-modules/email/inbox/attachments')
      const { isCalendarPart } = await import('../../core-modules/email/inbox/mime')
      const deps = await downloadDeps()
      const out: string[] = []
      for (const a of (await deps.inbox.store.listAttachments(messageId)).filter(isCalendarPart))
        out.push(new TextDecoder().decode((await downloadAttachment(deps, userId, a.id, { inline: false })).bytes))
      return out
    },
    async personalMail(userId, messageId) {
      const { inboxDeps } = await import('../../core-modules/email/inbox/live')
      const { readableMailbox } = await import('../../core-modules/email/inbox/service')
      const { InboxError } = await import('../../core-modules/email/inbox/errors')
      const deps = await inboxDeps()
      const message = await deps.store.getMessage(messageId)
      if (!message) return null
      const box = await deps.store.getMailbox(message.mailboxId)
      // The holder's own personal mailbox only (a shared one is never read for appointments).
      if (!box || box.kind !== 'personal' || box.ownerUserId !== userId) return null
      let view: Awaited<ReturnType<typeof readableMailbox>>
      try {
        view = await readableMailbox(deps, userId, box.id)
      } catch (err) {
        // Not (or no longer) theirs to read — e.g. the member left the company.
        if (err instanceof InboxError && err.code === 'not_found') return null
        throw err
      }
      return { mailbox: { id: view.id, address: view.address, aliases: view.aliases }, message }
    },
    async sendInvitation(userId, mail) {
      const { sendDeps } = await import('../../core-modules/email/inbox/live')
      const { sendInvitation } = await import('../../core-modules/email/inbox/send')
      const { InboxError } = await import('../../core-modules/email/inbox/errors')
      const { MailNotConfiguredError, MailSetupError } = await import(
        '$lib/server/mail/company-mail'
      )
      try {
        await sendInvitation(await sendDeps(), userId, mail)
        return { sent: true }
      } catch (err) {
        if (
          err instanceof InboxError ||
          err instanceof MailSetupError ||
          err instanceof MailNotConfiguredError
        )
          return { sent: false, reason: err.message }
        throw err
      }
    },
  },
    async ownMailbox(userId) {
      const { inboxDeps } = await import('../../core-modules/email/inbox/live')
      const { readableMailbox } = await import('../../core-modules/email/inbox/service')
      const { InboxError } = await import('../../core-modules/email/inbox/errors')
      const deps = await inboxDeps()
      const box = await deps.store.personalMailboxOf(userId)
      if (!box) return null
      try {
        // Read through the Inbox's access rule (a member who left reads no mailbox any more).
        const view = await readableMailbox(deps, userId, box.id)
        return view.disabled ? null : { id: view.id, address: view.address }
      } catch (err) {
        if (err instanceof InboxError && err.code === 'not_found') return null
        throw err
      }
    },
    async send(userId, mail) {
      const { sendDeps } = await import('../../core-modules/email/inbox/live')
      const { sendModuleMail } = await import('../../core-modules/email/inbox/send')
      const { InboxError } = await import('../../core-modules/email/inbox/errors')
      const { MailNotConfiguredError, MailSetupError } = await import('$lib/server/mail/company-mail')
      try {
        const sent = await sendModuleMail(await sendDeps(), userId, mail)
        return { sent: true, messageId: sent.id }
      } catch (err) {
        if (err instanceof InboxError || err instanceof MailSetupError || err instanceof MailNotConfiguredError)
          return { sent: false, reason: err.message }
        throw err
      }
    },
  }
}
