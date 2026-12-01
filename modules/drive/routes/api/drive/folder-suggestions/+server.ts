import type { RequestHandler } from '$lib/module-kit/types'
import { driveJson, listFolderSuggestions, liveFolderSuggestDeps, refreshFolderSuggestions, requestActor } from '../../../../seam'

/** GET: the person's open folder suggestions for their loose files (drive.folder_suggestions_list). */
export const GET: RequestHandler = (event) =>
  driveJson(event, async () => ({ suggestions: await listFolderSuggestions(await liveFolderSuggestDeps(), requestActor(event)) }))

/** POST: look afresh (Jev per loose file); replaces the open suggestions, moves nothing (drive.folder_suggestions_refresh). */
export const POST: RequestHandler = (event) =>
  driveJson(event, async () => refreshFolderSuggestions(await liveFolderSuggestDeps(), requestActor(event)))
