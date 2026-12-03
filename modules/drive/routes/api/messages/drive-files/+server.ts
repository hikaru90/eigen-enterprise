import { json } from '@sveltejs/kit'
import type { DriveFolderOption } from '$lib/messages/composer'
import type { RequestHandler } from '$lib/module-kit/types'
import { errorReport, refusalReport } from '$lib/server/errors/report'
import { driveJson, driveService, type Actor } from '../../../../seam'

const ATTEMPTED = 'Listing Drive files to share in a chat (/api/messages/drive-files)'
const MAX_RESULTS = 50

/**
 * Drive files the person may open, to share as a link in a chat (wish 80e2808a): without ?q the
 * files at the top of My drive and Shared with me; with ?q the Drive's own search (files only).
 * A read; the same reads are drive.list / drive.shared_with_me for the CLI and the agent.
 */
export const GET: RequestHandler = async (event) => {
  if (!event.locals.user) {
    return json(refusalReport('sign in first', { attempted: ATTEMPTED }), { status: 401 })
  }
  const actor: Actor = { kind: 'user', userId: event.locals.user.id }
  const q = event.url.searchParams.get('q')?.trim() ?? ''
  try {
    return await driveJson(event, async () => {
      const drive = await driveService()
      const out = new Map<string, DriveFolderOption>()
      const add = (id: string, name: string, pathLabel: string) => {
        if (!out.has(id) && out.size < MAX_RESULTS) out.set(id, { id, name, pathLabel, href: `/drive/file/${id}` })
      }
      if (!q) {
        const [myDrive, shared] = await Promise.all([drive.listFolder(actor, null), drive.sharedWithMe(actor)])
        for (const item of myDrive.items) if (item.type === 'file') add(item.id, item.name, myDrive.root.label)
        for (const item of shared) if (item.type === 'file') add(item.id, item.name, 'Shared with me')
      } else {
        const hits = (await drive.search(actor, q)).filter((i) => i.type === 'file' && !i.inArchive && !i.archivedAt)
        for (const item of hits) add(item.id, item.name, 'Drive')
      }
      return { files: [...out.values()] }
    })
  } catch (err) {
    console.error('[messages] drive-files failed', err)
    return json(
      errorReport(err, { attempted: ATTEMPTED, plain: (e) => (e instanceof Error ? e.message : String(e)) }),
      { status: 500 },
    )
  }
}
