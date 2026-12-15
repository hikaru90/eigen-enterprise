import type { ArrivedMail } from './ingest'
import type { NewMailNoticeDeps } from './new-mail-notice'
import { inboxDeps } from './live'
import { mailBellItems, notifyNewMail } from './new-mail-notice'
import { readableMailboxes } from './service'

/** Server words are English, as the other notifications' are (reminders, questions). */
const NO_SUBJECT = '(no subject)'

async function liveDeps(): Promise<NewMailNoticeDeps> {
  const inbox = await inboxDeps()
  const [{ usersWantingNewMailNotifications }, { pushToPerson }] = await Promise.all([
    import('$lib/server/settings/notification-settings'),
    import('$lib/server/push/person'),
  ])
  return {
    inbox,
    wanting: usersWantingNewMailNotifications,
    async ownAddresses(userId) {
      const me = (await inbox.members()).find((m) => m.id === userId)
      const boxes = await readableMailboxes(inbox, userId)
      return new Set([...(me ? [me.email] : []), ...boxes.flatMap((b) => [b.address, ...b.aliases])].map((a) => a.trim().toLowerCase()))
    },
    async push(userId, payload) {
      await pushToPerson(userId, payload)
    },
  }
}

/** A push for each new Inbox mail to the people who read the mailbox (at arrival, or once the spam sort kept it: arrival-live.ts). */
export async function pushNewMail(mail: ArrivedMail): Promise<void> {
  await notifyNewMail(await liveDeps(), mail, NO_SUBJECT)
}

/** The bell's mail items for a person (notifications inbox source). */
export async function newMailBellItems(userId: string) {
  return mailBellItems(await liveDeps(), userId, new Date(), NO_SUBJECT)
}
