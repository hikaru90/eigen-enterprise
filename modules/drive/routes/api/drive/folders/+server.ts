import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { z } from 'zod'
import { driveJson, driveService, parseBody, requestActor } from '../../../../seam'

const body = z.object({ parentId: z.string().min(1).nullable(), name: z.string() }).strict()

/** GET ?parent=<id|empty>: a folder's contents (the Move picker). POST: a new folder. */
export const GET: RequestHandler = (event) =>
  driveJson(event, async () => {
    const actor = requestActor(event)
    const parent = event.url.searchParams.get('parent') || null
    return (await driveService()).listFolder(actor, parent)
  })

export const POST: RequestHandler = (event) =>
  driveJson(event, async () => {
    const actor = requestActor(event)
    const b = await parseBody(event.request, body)
    return (await driveService()).createFolder(actor, b.parentId, b.name)
  })
