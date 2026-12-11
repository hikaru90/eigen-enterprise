import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { z } from 'zod'
import { driveJson, driveService, parseBody, requestActor } from '../../../../../../../seam'

const body = z.object({ keep: z.boolean() }).strict()

/** POST { keep }: switches keeping revisions on or off for this file (drive.set_keep_revisions). */
export const POST: RequestHandler = (event) =>
  driveJson(event, async () => {
    const b = await parseBody(event.request, body)
    return (await driveService()).setKeepRevisions(requestActor(event), event.params.id, b.keep)
  })
