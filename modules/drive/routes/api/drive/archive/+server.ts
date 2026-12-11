import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { archiveBody, driveJson, driveService, parseBody, requestActor } from '../../../../seam'

/** POST { items }: archives each item the person may edit (the suggestions they confirmed); says why for the rest. */
export const POST: RequestHandler = (event) =>
  driveJson(event, async () => {
    const actor = requestActor(event)
    const b = await parseBody(event.request, archiveBody)
    return (await driveService()).archiveMany(actor, b.items)
  })

/** DELETE { items }: the selection bar's Unarchive — brings back each item the person may edit; says why for the rest. */
export const DELETE: RequestHandler = (event) =>
  driveJson(event, async () => {
    const actor = requestActor(event)
    const b = await parseBody(event.request, archiveBody)
    return (await driveService()).unarchiveMany(actor, b.items)
  })
