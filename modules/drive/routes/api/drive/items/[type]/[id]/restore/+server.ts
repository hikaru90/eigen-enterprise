import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { driveJson, driveService, itemType, requestActor } from '../../../../../../../seam'

export const POST: RequestHandler = (event) =>
  driveJson(event, async () =>
    (await driveService()).restore(
      requestActor(event),
      itemType(event.params.type),
      event.params.id,
    ),
  )
