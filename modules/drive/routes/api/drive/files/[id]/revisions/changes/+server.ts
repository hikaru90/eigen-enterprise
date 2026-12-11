import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { z } from 'zod'
import { diffAsText, DriveError, driveJson, driveService, liveSuggestChat, parseBody, requestActor, summarizeRevisionDiff } from '../../../../../../../seam'

const body = z.object({ from: z.string().min(1), to: z.string().min(1).nullable() }).strict()

/**
 * GET ?from=<revision>&to=<revision> (to omitted: the current text): the line diff
 * (drive.diff_revisions). POST { from, to }: the AI's short summary of that diff
 * (drive.summarize_revision_diff); no AI provider → 503 with a plain sentence.
 */
export const GET: RequestHandler = (event) =>
  driveJson(event, async () => {
    const from = event.url.searchParams.get('from')
    if (!from) throw new DriveError('invalid', 'Name the revision to compare from (?from=<revision id>).')
    const d = await (await driveService()).diffRevisions(requestActor(event), event.params.id, from, event.url.searchParams.get('to'))
    return { ...d, text: diffAsText(d) }
  })

export const POST: RequestHandler = (event) =>
  driveJson(event, async () => {
    const b = await parseBody(event.request, body)
    return summarizeRevisionDiff({ drive: await driveService(), chat: liveSuggestChat }, requestActor(event), event.params.id, b.from, b.to)
  })
