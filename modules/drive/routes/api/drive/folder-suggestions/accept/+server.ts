import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { acceptFolderSuggestions, driveJson, folderSuggestionIdsBody, liveFolderSuggestDeps, parseBody, requestActor } from '../../../../../seam'

/** POST { ids }: the person approves — each file moves into its suggested folder; a new-folder suggestion makes the folder first (drive.folder_suggestion_accept). */
export const POST: RequestHandler = (event) =>
  driveJson(event, async () => {
    const actor = requestActor(event)
    const b = await parseBody(event.request, folderSuggestionIdsBody)
    return acceptFolderSuggestions(await liveFolderSuggestDeps(), actor, b.ids)
  })
