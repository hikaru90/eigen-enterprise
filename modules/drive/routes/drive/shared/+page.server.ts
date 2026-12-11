import type { PageServerLoad } from 'eigen-sdk/official/ui/types'
import { DRIVE_LISTING } from '../../../invalidation'
import { driveService, drivePage, requestActor } from '../../../seam'

/** Shared with me: what other people shared with you (the top-most shared item, not each file inside). */
export const load = (async (event) => {
  event.depends(DRIVE_LISTING)
  const actor = requestActor(event)
  const drive = await driveService()
  return drivePage(async () => {
    const items = await drive.sharedWithMe(actor)
    return { items, describe: await drive.describeItems(actor, items) }
  })
}) satisfies PageServerLoad
