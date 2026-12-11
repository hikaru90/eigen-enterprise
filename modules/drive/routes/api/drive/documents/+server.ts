import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { z } from 'zod'
import { DOCUMENT_KINDS, driveJson, driveService, parseBody, requestActor } from '../../../../seam'

const body = z
  .object({
    folderId: z.string().min(1).nullable(),
    kind: z.enum(DOCUMENT_KINDS),
    name: z.string().optional(),
  })
  .strict()

/** New → Document (.md) / Table (.csv) / Spreadsheet (.xlsx): an empty file. */
export const POST: RequestHandler = (event) =>
  driveJson(event, async () => {
    const actor = requestActor(event)
    const b = await parseBody(event.request, body)
    return (await driveService()).createDocument(actor, b.folderId, b.kind, b.name)
  })
