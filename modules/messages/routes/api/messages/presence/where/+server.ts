import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { presenceOf } from 'eigen-sdk/official'
import { messagesContext } from '../../../../../context'
import { messagesRoute, readJson } from '../../../../../http'
import { setShareWhere } from '../../../../../presence'

/**
 * { shareWhere: boolean } — the person's own "Share where I am" switch
 * (plan/phase-multiplayer-presence.md; the CLI's is messages.set_share_where).
 * Stored, then the live presence follows; answers their presence.
 */
export const PUT: RequestHandler = ({ locals, request }) =>
  messagesRoute(locals.user, 'Switching Share where I am (/api/messages)', async (userId, d) => {
    const presence = presenceOf(messagesContext())
    return { presence: await setShareWhere(d, await presence.tracker(), await presence.shareWhere(), userId, await readJson(request)) }
  })
