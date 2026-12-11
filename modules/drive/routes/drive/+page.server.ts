import type { PageServerLoad } from 'eigen-sdk/official/ui/types'
import { DRIVE_LISTING } from '../../invalidation'
import { driveService, drivePage, requestActor } from '../../seam'

/** Drive overview: all accessible top-level items across My drive, Shared with me, Messages and sources; ?q= searches by name, ?origin= selects an origin filter. */
export const load = (async (event) => {
  event.depends(DRIVE_LISTING)
  const actor = requestActor(event)
  const drive = await driveService()
  const q = event.url.searchParams.get('q')?.trim() ?? ''
  const origin = event.url.searchParams.get('origin')?.trim() || null
  return drivePage(async () => {
    // The listing and a search don't depend on each other: one round trip, not two.
    const [items, results] = await Promise.all([drive.listOverview(actor), q ? drive.search(actor, q) : null])
    return {
      items,
      canEdit: true,
      root: { label: 'Overview', href: '/drive' },
      origin,
      query: q,
      results,
      describe: await drive.describeItems(actor, results ?? items),
    }
  })
}) satisfies PageServerLoad
