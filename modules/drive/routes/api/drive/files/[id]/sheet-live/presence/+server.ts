import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { driveJson, parseBody, requestActor } from '../../../../../../../seam'
import { presenceSchema } from '../../../../../../../sheet-live/http'
import { sheetLiveListening } from '../../../../../../../sheet-live/live'

export const POST: RequestHandler = (event) =>
  driveJson(event, async () => {
    const actor = requestActor(event)
    const body = await parseBody(event.request, presenceSchema)
    await (await sheetLiveListening()).presence(actor, event.params.id, body)
    return { ok: true }
  })
