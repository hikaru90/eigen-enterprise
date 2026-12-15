import type { MailboxRow } from './store'

/** Who a mailbox's AI work is for and billed to: its one reader, else (a group) the company's owner. Null = nobody reads it. */
export async function mailboxPayer(
  box: Pick<MailboxRow, 'ownerUserId' | 'groupId'>,
  companyOwner: () => Promise<string | null>,
): Promise<string | null> {
  if (box.ownerUserId !== null) return box.ownerUserId
  return box.groupId === null ? null : companyOwner()
}
