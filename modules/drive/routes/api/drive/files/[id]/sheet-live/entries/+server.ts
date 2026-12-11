import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { driveJson, requestActor } from '../../../../../../../seam'
import { parseAfter } from '../../../../../../../sheet-live/http'
import { sheetLiveListening } from '../../../../../../../sheet-live/live'

export const GET: RequestHandler = (event) =>
  driveJson(event, async () => {
    const actor = requestActor(event)
    const after = parseAfter(event.url.searchParams.get('after'))
    const entries = await (await sheetLiveListening()).entriesAfter(actor, event.params.id, after)
    return { entries }
  })
