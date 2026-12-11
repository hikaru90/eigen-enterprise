import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { dismissFolderSuggestions, driveJson, folderSuggestionIdsBody, liveFolderSuggestDeps, parseBody, requestActor } from '../../../../../seam'

/** POST { ids }: drops the suggestions, nothing moves (drive.folder_suggestion_dismiss). */
export const POST: RequestHandler = (event) =>
  driveJson(event, async () => {
    const actor = requestActor(event)
    const b = await parseBody(event.request, folderSuggestionIdsBody)
    return dismissFolderSuggestions(await liveFolderSuggestDeps(), actor, b.ids)
  })
