import type { PageServerLoad } from 'eigen-sdk/official/ui/types'
import { DRIVE_LISTING } from '../../../invalidation'
import { driveService, drivePage, requestActor } from '../../../seam'

/** Trash: what you (or others, in what you can change) moved to the trash. */
export const load = (async (event) => {
  event.depends(DRIVE_LISTING)
  const actor = requestActor(event)
  const drive = await driveService()
  return drivePage(async () => {
    const items = await drive.trash(actor)
    return { items, describe: await drive.describeItems(actor, items) }
  })
}) satisfies PageServerLoad
