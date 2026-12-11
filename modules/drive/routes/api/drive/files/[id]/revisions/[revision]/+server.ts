import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { driveJson, driveService, requestActor } from '../../../../../../../seam'

/** GET one revision's text (view an older version). */
export const GET: RequestHandler = (event) =>
  driveJson(event, async () =>
    (await driveService()).readRevision(
      requestActor(event),
      event.params.id,
      event.params.revision,
    ),
  )
