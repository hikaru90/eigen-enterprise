import type { RequestHandler } from '$lib/module-kit/types'
import { requestActor } from '../../../../../../../seam'
import { sheetLiveStreamResponse } from '../../../../../../../sheet-live/http'
import { sheetLiveListening } from '../../../../../../../sheet-live/live'

export const GET: RequestHandler = async (event) => {
  const actor = requestActor(event)
  return sheetLiveStreamResponse(event, await sheetLiveListening(), actor, event.params.id)
}
