import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { z } from 'zod'
import { driveJson, driveService, parseBody, requestActor } from '../../../../../../seam'

const body = z
  .object({ restore: z.string().min(1), session: z.string().min(8).max(100).optional() })
  .strict()

/** GET the revisions (newest first) and whether the file keeps them; POST { restore: <revisionId> } saves that revision again as the newest. */
export const GET: RequestHandler = (event) =>
  driveJson(event, async () => {
    const drive = await driveService()
    const actor = requestActor(event)
    return {
      revisions: await drive.listRevisions(actor, event.params.id),
      keepRevisions: await drive.keepsRevisions(actor, event.params.id),
    }
  })

export const POST: RequestHandler = (event) =>
  driveJson(event, async () => {
    const actor = requestActor(event)
    const b = await parseBody(event.request, body)
    return (await driveService()).restoreRevision(actor, event.params.id, b.restore, b.session)
  })
