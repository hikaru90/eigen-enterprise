import { json } from '@sveltejs/kit'
import type { DriveFileOption } from 'eigen-sdk/official/published/messages/composer'
import type { RequestHandler } from 'eigen-sdk/official/ui/types'
import { pageActions, pageHost } from 'eigen-sdk/official'
import { driveJson, driveService, type Actor } from '../../../../seam'

const ATTEMPTED = 'Listing Drive files to share (/api/messages/drive-files)'
const MAX_RESULTS = 50

type Listed = { type: string; id: string; name: string; mime?: string; updatedAt: Date; archivedAt: Date | null; inArchive?: boolean }

const option = (f: Listed, pathLabel: string): DriveFileOption => ({
  id: f.id,
  name: f.name,
  mime: f.mime ?? 'application/octet-stream',
  pathLabel,
  href: `/drive/file/${f.id}`,
})

/**
 * The files Messages' composer offers to share as a link (Contribute 80e2808a), read as the person
 * with their own Drive access (the same reads as drive.list / drive.shared_with_me / Drive search):
 * without ?q the newest of My Drive and Shared with me, with ?q the matching files (archived last).
 */
export const GET: RequestHandler = async (event) => {
  if (!event.locals.user) {
    return json(pageActions().refusalReport('sign in first', { attempted: ATTEMPTED }), { status: 401 })
  }
  const actor: Actor = { kind: 'user', userId: event.locals.user.id }
  const q = event.url.searchParams.get('q')?.trim() ?? ''
  try {
    return await driveJson(event, async () => {
      const drive = await driveService()
      if (!q) {
        const [myDrive, shared] = await Promise.all([drive.listFolder(actor, null), drive.sharedWithMe(actor)])
        const listed: Array<{ f: Listed; where: string }> = [
          ...myDrive.items.map((f) => ({ f: f as Listed, where: myDrive.root.label })),
          ...shared.map((f) => ({ f: f as Listed, where: 'Shared with me' })),
        ].filter((x) => x.f.type === 'file')
        listed.sort((a, b) => b.f.updatedAt.getTime() - a.f.updatedAt.getTime())
        const seen = new Set<string>()
        const files: DriveFileOption[] = []
        for (const { f, where } of listed) {
          if (seen.has(f.id) || files.length >= MAX_RESULTS) continue
          seen.add(f.id)
          files.push(option(f, where))
        }
        return { files }
      }
      const hits = ((await drive.search(actor, q)) as Listed[]).filter((i) => i.type === 'file')
      const ordered = [...hits.filter((i) => !i.inArchive && !i.archivedAt), ...hits.filter((i) => i.inArchive || i.archivedAt)]
      return { files: ordered.slice(0, MAX_RESULTS).map((f) => option(f, 'Search')) }
    })
  } catch (err) {
    console.error('[messages] drive-files failed', err)
    return json(pageHost().errorReport(err, { attempted: ATTEMPTED, plain: (e) => (e instanceof Error ? e.message : String(e)) }), { status: 500 })
  }
}
