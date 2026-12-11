import type { PageServerLoad } from 'eigen-sdk/official/ui/types'
import { DRIVE_LISTING } from '../../../invalidation'
import { driveService, drivePage, requestActor } from '../../../seam'

/** Messages: one folder per conversation whose attachments you can open (Messages keeps them in Drive). */
export const load = (async (event) => {
  event.depends(DRIVE_LISTING)
  const actor = requestActor(event)
  const drive = await driveService()
  return drivePage(async () => {
    const items = await drive.messagesFolders(actor)
    return { items, describe: await drive.describeItems(actor, items) }
  })
}) satisfies PageServerLoad
