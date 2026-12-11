import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { driveJson, listFolderSuggestions, listNewFolderSuggestions, liveFolderSuggestDeps, refreshFolderSuggestions, requestActor } from '../../../../seam'

/** GET: the person's open folder suggestions for their loose files, existing and new folders (drive.folder_suggestions_list). */
export const GET: RequestHandler = (event) =>
  driveJson(event, async () => {
    const deps = await liveFolderSuggestDeps()
    const actor = requestActor(event)
    return { suggestions: await listFolderSuggestions(deps, actor), newFolders: await listNewFolderSuggestions(deps, actor) }
  })

/** POST: look afresh (Jev per loose file; new folders for the rest); replaces the open suggestions, moves nothing (drive.folder_suggestions_refresh). */
export const POST: RequestHandler = (event) =>
  driveJson(event, async () => refreshFolderSuggestions(await liveFolderSuggestDeps(), requestActor(event)))
