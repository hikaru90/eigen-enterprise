import { inboxHref, type InboxState } from '../../../../modules/email/inbox/url'

/**
 * Email's access answers for other modules (Contacts' mail history), so an official module never
 * bundles Email's inbox code: which mailboxes this person may read (`readableMailboxes`: personal =
 * its member only, shared = its group) and where one mail opens in the Inbox reader (which checks
 * access again). Contacts reached these through its core route file until it became an official
 * module (plan/phase-module-releases.md step 3).
 */
export async function readableMailboxesOf(
  userId: string,
): Promise<Array<{ id: string; address: string }>> {
  const [{ inboxDeps }, { readableMailboxes }] = await Promise.all([
    import('../../../../modules/email/inbox/live'),
    import('../../../../modules/email/inbox/service'),
  ])
  return readableMailboxes(await inboxDeps(), userId)
}

/** The Inbox reader's URL of one mail. */
export function inboxMailHref(m: {
  mailboxId: string
  folder: InboxState['folder']
  id: string
}): string {
  return inboxHref('/m/email/inbox', { box: m.mailboxId, folder: m.folder, m: m.id })
}
