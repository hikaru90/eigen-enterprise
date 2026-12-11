import { and, desc, inArray, notInArray, sql } from 'drizzle-orm'
import type { MailWithItem, ModuleMail } from '../../../../contracts/sdk/official/mail'
import type { AppDatabase } from '$lib/server/db/context'
import { mailMessages } from '$lib/server/db/email.schema'
import { inboxMessages } from '$lib/server/db/inbox.schema'

/**
 * Mail a person may read that was exchanged with some addresses: the SDK's `ctx.mail.mailWith`
 * (contracts/sdk/official/mail.ts), first used by a contact's history (Contribute b8a87a25; moved
 * here from modules/contacts/mail-history.ts when contacts went onto the SDK — Email is core, and a
 * module's own connection cannot read mail tables). A module never decides who reads a mailbox:
 * Email does. `mailWithPort` asks Email's own functions — `readableMailboxes` (personal: only its
 * member; shared: its group; the owner included in "nobody else") and the Company-mail rule (the
 * owner and admins: what the company sends; never a member's webmail, which writes no
 * `mail_messages` row) — and only then reads mail, restricted to exactly those mailbox ids. Spam and
 * Trash are left out. Subjects and snippets only; the link opens the mail where Email shows it (and
 * checks access again).
 */

/** The newest mails per source when a caller names no limit (a contact's history asks for its own). */
export const MAIL_WITH_LIMIT = 50

/** Folders whose mail is not part of anyone's history. */
const NOT_HISTORY = ['spam', 'trash'] as const

/** `(a, b, …)` of the addresses, each a bound parameter. */
const list = (addresses: string[]) => sql`(${sql.join(
  addresses.map((a) => sql`${a}`),
  sql`, `,
)})`

const addressIn = (field: 'from' | 'to' | 'cc' | 'bcc', addresses: string[]) =>
  field === 'from'
    ? sql`lower(${inboxMessages.from} ->> 'address') in ${list(addresses)}`
    : sql`exists (select 1 from jsonb_array_elements(${inboxMessages[field]}) p where lower(p ->> 'address') in ${list(addresses)})`

/** Mail from or to these addresses (lower case) in these mailboxes, newest first. */
export async function mailboxMailWith(
  db: AppDatabase,
  boxes: Array<{ id: string; address: string }>,
  addresses: string[],
  /** Where the mail opens (Email's Inbox reader link). */
  hrefOf: (m: { mailboxId: string; folder: (typeof inboxMessages.$inferSelect)['folder']; id: string }) => string,
  limit: number = MAIL_WITH_LIMIT,
): Promise<MailWithItem[]> {
  if (boxes.length === 0 || addresses.length === 0) return []
  const addressOf = new Map(boxes.map((b) => [b.id, b.address]))
  const rows = await db
    .select({
      id: inboxMessages.id,
      mailboxId: inboxMessages.mailboxId,
      folder: inboxMessages.folder,
      subject: inboxMessages.subject,
      snippet: inboxMessages.snippet,
      receivedAt: inboxMessages.receivedAt,
    })
    .from(inboxMessages)
    .where(
      and(
        inArray(inboxMessages.mailboxId, [...addressOf.keys()]),
        notInArray(inboxMessages.folder, [...NOT_HISTORY]),
        sql`(${addressIn('from', addresses)} or ${addressIn('to', addresses)} or ${addressIn('cc', addresses)} or ${addressIn('bcc', addresses)})`,
      ),
    )
    .orderBy(desc(inboxMessages.receivedAt), desc(inboxMessages.id))
    .limit(limit)
  return rows.map((r) => ({
    id: r.id,
    // Your own copy in Sent is mail you sent them; everything else came in.
    direction: r.folder === 'sent' ? 'sent' : 'received',
    via: { kind: 'mailbox', address: addressOf.get(r.mailboxId)! },
    subject: r.subject,
    snippet: r.snippet === '' ? null : r.snippet,
    at: r.receivedAt,
    href: hrefOf(r),
  }))
}

/** What the company sent to these addresses (lower case), newest first — for the Company-mail rule's readers only. */
export async function companyMailTo(db: AppDatabase, addresses: string[], limit: number = MAIL_WITH_LIMIT): Promise<MailWithItem[]> {
  if (addresses.length === 0) return []
  const rows = await db
    .select({ id: mailMessages.id, subject: mailMessages.subject, status: mailMessages.status, createdAt: mailMessages.createdAt })
    .from(mailMessages)
    .where(sql`lower(${mailMessages.toAddress}) in ${list(addresses)}`)
    .orderBy(desc(mailMessages.createdAt), desc(mailMessages.id))
    .limit(limit)
  return rows.map((r) => ({
    id: r.id,
    direction: 'sent',
    via: { kind: 'company', status: r.status },
    subject: r.subject,
    snippet: null,
    at: r.createdAt,
    href: `/m/email/logs/${r.id}`,
  }))
}

/** What the port is built from: Email's two access answers and the two queries. */
export type MailWithSources = {
  /** The mailboxes this person reads (Email's `readableMailboxes`). */
  readableMailboxes: (userId: string) => Promise<Array<{ id: string; address: string }>>
  /** The Company-mail rule: the owner and admins (Email's `requireAdmin` asks the same). */
  readsCompanyMail: (userId: string) => Promise<boolean>
  mailbox: (boxes: Array<{ id: string; address: string }>, addresses: string[]) => Promise<MailWithItem[]>
  company: (addresses: string[]) => Promise<MailWithItem[]>
}

/** Email's access answers first, then only the mail they allow. */
export function mailWithPort(src: MailWithSources): (userId: string, addresses: string[]) => Promise<MailWithItem[]> {
  return async (userId, addresses) => {
    const [boxes, company] = await Promise.all([src.readableMailboxes(userId), src.readsCompanyMail(userId)])
    const [mine, sent] = await Promise.all([
      boxes.length > 0 ? src.mailbox(boxes, addresses) : Promise.resolve([]),
      company ? src.company(addresses) : Promise.resolve([]),
    ])
    return [...mine, ...sent]
  }
}

/**
 * The live service (`ctx.mail`, injected by the module host): Email's own access functions decide
 * what this person reads — `readableMailboxesOf` (through `$lib/server/mail/mailbox-access`) and the
 * Company-mail rule (`isUserAdmin`, the same check as `requireAdmin`) — and only then the queries
 * above read mail, restricted to exactly those mailboxes. Links open the mail in the Inbox reader or
 * Email › Logs, which check access again. Every service is imported when first called.
 */
/** Only `mailWith`: the host adds `company` (Email's company mail) when it builds ctx.mail. */
export const liveModuleMail: Pick<ModuleMail, 'mailWith'> = {
  async mailWith(personId, addresses, limit) {
    const [{ readableMailboxesOf, inboxMailHref }, { isUserAdmin }, { appSql, createScopedDrizzle }] = await Promise.all([
      import('$lib/server/mail/mailbox-access'),
      import('$lib/server/auth/user-role'),
      import('$lib/server/db'),
    ])
    const db = createScopedDrizzle(appSql)
    return mailWithPort({
      readableMailboxes: readableMailboxesOf,
      readsCompanyMail: isUserAdmin,
      mailbox: (boxes, list) => mailboxMailWith(db, boxes, list, inboxMailHref, limit),
      company: (list) => companyMailTo(db, list, limit),
    })(personId, addresses)
  },
}
