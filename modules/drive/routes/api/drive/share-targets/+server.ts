import type { RequestHandler } from '$lib/module-kit/types'
import { driveJson, driveService, requestActor } from '../../../../seam'

/** People and groups the Share dialog can name (signed-in members only). */
export const GET: RequestHandler = (event) =>
  driveJson(event, async () => {
    requestActor(event)
    return (await driveService()).shareTargets()
  })
