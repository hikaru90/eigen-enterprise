import type { ContactMail } from '../../../../service'
import { companyMailTo, contactMailPort, mailboxMailWith } from '../../../../mail-history'

/**
 * Mail in a contact's history, wired here because modules don't import each
 * other: Email's own access functions decide what this person reads —
 * `readableMailboxes` (personal: its member only; shared: its group, through
 * the core's `$lib/server/mail/mailbox-access`) and the Company-mail rule
 * (`isUserAdmin`, the same check as `requireAdmin`) — and only then the
 * contacts module's queries read mail, restricted to exactly those mailboxes.
 * Links open the mail in the Inbox reader or Email › Logs, which check access again.
 */
export async function liveContactMail(userId: string, addresses: string[]): Promise<ContactMail[]> {
  const [{ readableMailboxesOf, inboxMailHref }, { isUserAdmin }, { appSql, createScopedDrizzle }] =
    await Promise.all([
      import('$lib/server/mail/mailbox-access'),
      import('$lib/server/auth/user-role'),
      import('$lib/server/db'),
    ])
  const db = createScopedDrizzle(appSql)
  return contactMailPort({
    readableMailboxes: readableMailboxesOf,
    readsCompanyMail: isUserAdmin,
    mailbox: (boxes, list) => mailboxMailWith(db, boxes, list, inboxMailHref),
    company: (list) => companyMailTo(db, list),
  })(userId, addresses)
}
