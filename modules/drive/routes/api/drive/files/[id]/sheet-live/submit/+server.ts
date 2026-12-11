import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import type { SubmitRequest } from 'eigen-sdk/official/office/xlsx/collab/protocol'
import { driveJson, parseBody, requestActor } from '../../../../../../../seam'
import { submitSchema } from '../../../../../../../sheet-live/http'
import { sheetLiveListening } from '../../../../../../../sheet-live/live'

export const POST: RequestHandler = (event) =>
  driveJson(event, async () => {
    const actor = requestActor(event)
    const body = (await parseBody(event.request, submitSchema)) as SubmitRequest
    return (await sheetLiveListening()).submit(actor, event.params.id, body)
  })
