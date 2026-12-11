import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { driveJson, requestActor } from '../../../../../../../seam'
import { sheetLiveListening } from '../../../../../../../sheet-live/live'

export const POST: RequestHandler = (event) =>
  driveJson(event, async () => {
    const actor = requestActor(event)
    return (await sheetLiveListening()).join(actor, event.params.id)
  })
