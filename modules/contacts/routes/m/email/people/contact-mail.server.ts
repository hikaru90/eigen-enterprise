import type { ContactMail } from '../../../../service'

/**
 * Mail in a contact's history: the core's mail service (`ctx.mail`, contracts/sdk/official/mail.ts)
 * applies Email's own access rules — the mailboxes this person reads and the Company-mail rule — and
 * only then reads mail, restricted to exactly that. Contacts never reads a mailbox on its own. Links
 * open the mail in the Inbox reader or Email › Logs, which check access again.
 */
export async function liveContactMail(userId: string, addresses: string[]): Promise<ContactMail[]> {
  const { liveContactMail: port } = await import('../../../../live')
  return port()(userId, addresses)
}
