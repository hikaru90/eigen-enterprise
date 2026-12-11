import type { RecapDeps } from './types'
import { recapMessages } from './messages'
import type { RecapInbox } from './published/ports'
import { RECAP_HREF } from './run'
import { BELL_DAYS } from './types'

/**
 * The recap on the bell (port `recap.inbox`, read by the notification inbox): the member's newest
 * sent recap of the last BELL_DAYS days, one item. Read/unread is the inbox's own (its key is the
 * recap's id, so each new recap is unread); it leaves when a newer recap replaces it or it ages out.
 */
export function recapInbox(d: Pick<RecapDeps, 'store' | 'now' | 'locale'>): RecapInbox {
  return {
    async itemsFor(userId) {
      const since = new Date(d.now().getTime() - BELL_DAYS * 24 * 60 * 60 * 1000)
      const recap = await d.store.newestSent(userId, since)
      if (!recap || recap.body === null) return []
      const locale = await d.locale(userId)
      return [
        {
          key: `recap:${recap.id}`,
          kind: 'recap',
          title: recapMessages.t('recap_push_title', locale),
          detail: recap.body,
          href: RECAP_HREF,
          at: recap.createdAt.toISOString(),
        },
      ]
    },
  }
}
