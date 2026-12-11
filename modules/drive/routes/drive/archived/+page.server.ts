import type { PageServerLoad } from 'eigen-sdk/official/ui/types'
import { DRIVE_LISTING } from '../../../invalidation'
import { driveService, drivePage, requestActor, SUGGEST_DEFAULT_DAYS } from '../../../seam'

/** Archived: what was archived among the items you can open, grouped by the folder each is in. */
export const load = (async (event) => {
  event.depends(DRIVE_LISTING)
  const actor = requestActor(event)
  const drive = await driveService()
  return drivePage(async () => ({ groups: await drive.archived(actor), suggestDays: SUGGEST_DEFAULT_DAYS }))
}) satisfies PageServerLoad
