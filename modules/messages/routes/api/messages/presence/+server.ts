import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { CLOSURE_CURSOR_ERROR, presenceOf } from 'eigen-sdk/official'
import { messagesContext } from '../../../../context'
import { messagesRoute, readJson } from '../../../../http'
import { reportPresence, setDoNotDisturb } from '../../../../presence'
import { MessagesError } from '../../../../service'

const presenceService = () => presenceOf(messagesContext())
const tracker = () => presenceService().tracker()

/**
 * The closure toasts (plan/phase-projects-gtd.md "Delivery of toasts"): a beat that carries
 * `closureCursor` (null on the tab's first beat) gets the colleagues' task closes since it.
 */
async function closureToasts(userId: string, raw: unknown) {
  try {
    return await presenceService().closureToasts(userId, raw)
  } catch (err) {
    // Only a malformed cursor is the caller's mistake; the core's reason is the message.
    if (err instanceof Error && err.name === CLOSURE_CURSOR_ERROR) throw new MessagesError('invalid', err.message)
    throw err
  }
}

/**
 * Heartbeat { clientId, state: active | idle | gone, where, closureCursor? } from one of the
 * person's tabs; answers their presence (and, with a cursor, { closures, closureCursor }).
 */
export const POST: RequestHandler = ({ locals, request }) =>
  messagesRoute(locals.user, 'Sending a presence heartbeat (/api/messages)', async (userId, d) => {
    const body = await readJson(request)
    const presence = await reportPresence(d, await tracker(), userId, body)
    if (!('closureCursor' in body) || body.state === 'gone') return { presence }
    const { closures, cursor } = await closureToasts(userId, body.closureCursor)
    return { presence, closures, closureCursor: cursor }
  })

/** { doNotDisturb: boolean } — the person's own toggle; answers their presence. */
export const PUT: RequestHandler = ({ locals, request }) =>
  messagesRoute(locals.user, 'Switching Do not disturb (/api/messages)', async (userId, d) => ({
    presence: await setDoNotDisturb(d, await tracker(), userId, await readJson(request)),
  }))
