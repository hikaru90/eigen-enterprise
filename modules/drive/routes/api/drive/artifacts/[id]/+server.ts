import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { z } from 'zod'
import { driveJson, driveService, parseBody, requestActor } from '../../../../../seam'
import { blobsOf } from 'eigen-sdk/official'
import { driveContext } from '../../../../../context'
import { artifactViewFor } from '../../../../../artifact-tools'

/**
 * GET: what the assistant's artifact panel shows — the artifact's kind and a
 * fresh sandboxed view address (= artifacts.read with view_url, as this person).
 */
export const GET: RequestHandler = async (event) => {
  const actor = requestActor(event)
  if (actor.kind !== 'user') throw new Error('requestActor returned a non-person actor')
  return driveJson(event, async () => artifactViewFor(await driveService(), actor.userId, event.params.id, async (s) => blobsOf(driveContext()).viewTokens.url(s)))
}

const body = z.object({ content: z.string().min(1), baseSha256: z.string().regex(/^[0-9a-f]{64}$/) }).strict()

/** PUT: the page as the person filled it in, a new version (= artifacts.update with content); refused when the file changed since `baseSha256`. */
export const PUT: RequestHandler = (event) =>
  driveJson(event, async () => {
    const actor = requestActor(event)
    const b = await parseBody(event.request, body)
    return (await driveService()).writeHtml(actor, event.params.id, b.content, { baseSha256: b.baseSha256 })
  })
