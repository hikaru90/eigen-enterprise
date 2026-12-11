import type { LayoutServerLoad } from './$types'
import { error, redirect } from '@sveltejs/kit'
import { sql } from 'drizzle-orm'
import type { DriveActor, DriveFilesPort } from '$lib/ports/drive'
import { userCapabilities } from '$lib/server/auth/require-capability'
import { appKernel } from '$lib/server/boot'
import { rowsFromDbExecute } from '$lib/server/db/execute-rows'
import { formatBytes } from '$lib/server/drive-files/limits'
import { driveFiles } from '$lib/server/drive-files/port'

/** Drive's module id (an official module; the core never imports it). */
const DRIVE_MODULE_ID = 'drive'

/** The GitHub repos module's id (an official module; the core never imports it). */
const REPOS_MODULE_ID = 'repos'

/**
 * How many repos sync into Drive (the repos module's tokens' enabled repos): the Drive header shows
 * this on every Drive page, whether or not the module is switched on, as before it moved out of the
 * core. The table is the module's now (adopted into mod_repos, modules/repos/schema.ts; the core
 * never imports a module's schema), read through the compatibility view the adoption leaves at its
 * old name. drizzle/next-release/repos_adoption_contract.sql drops that view: this read moves to the
 * module before it ships.
 */
async function connectedRepoCount(): Promise<number> {
  const { appDbAsyncLocal, appSql, createScopedDrizzle } = await import('$lib/server/db')
  const db = appDbAsyncLocal.getStore() ?? createScopedDrizzle(appSql)
  const [row] = rowsFromDbExecute<{ n: number }>(
    await db.execute(sql`SELECT count(*)::int AS n FROM repo_sources WHERE enabled`),
  )
  return row?.n ?? 0
}

/** A folder or file page's id from the URL (/drive/folder/<id>, /drive/file/<id>), else null. */
function itemOf(pathname: string): { type: 'folder' | 'file'; id: string } | null {
  const m = /^\/drive\/(folder|file)\/([^/]+)\/?$/.exec(pathname)
  return m ? { type: m[1] as 'folder' | 'file', id: decodeURIComponent(m[2]!) } : null
}

/**
 * Where the open folder's or file's path starts (its root's href), for the rail's current section.
 * The page itself (a Drive module page) answers not-found/forbidden; here that is simply no root.
 */
async function rootHrefOf(drive: DriveFilesPort, actor: DriveActor, pathname: string): Promise<string | null> {
  const item = itemOf(pathname)
  if (!item) return null
  try {
    return (await drive.pathRoot(actor, item.type, item.id)).href
  } catch (err) {
    const code = drive.errorCode(err)
    if (code === 'not_found' || code === 'forbidden' || code === 'invalid') return null
    throw err
  }
}

/**
 * The Drive area (D1): one header with My drive · Shared with me · Trash and
 * the storage the company's files take on disk; plus one section per
 * read-only source root the person can open (e.g. GitHub), by its name. Drive is a system module; its
 * status comes from the activation the kernel gates its tools on.
 * `github` (Drive → GitHub, the repos settings): only for people who may
 * connect repos (repos.manage) while the GitHub repos plugin is registered —
 * with how many repos are connected, for the button's label; null otherwise.
 * `rootHref`: on a folder or file page, where its path starts (the rail marks that section).
 * The layout stays in the core so the repos page (/drive/github, its own module) renders inside it;
 * Drive's data comes through port drive.files.
 */
export const load: LayoutServerLoad = async (event) => {
  // Layout loads finish inside the request before this load may redirect (round 6 X3b).
  await event.parent()
  if (!event.locals.user) throw redirect(302, '/login')
  // Drive's uploads refresh the storage figure alone (modules/drive/invalidation.ts DRIVE_STORAGE).
  event.depends('drive:storage')
  const kernel = await appKernel()
  const manifest = kernel.modules.get(DRIVE_MODULE_ID)
  if (!manifest) throw error(404, 'No such module')
  const actor: DriveActor = { kind: 'user', userId: event.locals.user.id }
  // Every Drive page waits for this load (the page host awaits its parent): reads that don't
  // depend on each other go out together (wish bb02dfb3), two round trips at most.
  const github = userCapabilities(event.locals.user.id).then(async (capabilities) =>
    capabilities['repos.manage'] && kernel.modules.get(REPOS_MODULE_ID)
      ? { connectedRepos: await connectedRepoCount() }
      : null,
  )
  // Awaited below on every path; this only keeps a failure that lands while the activation read
  // is still out from being reported as unhandled (the load then fails with that error anyway).
  github.catch(() => {})
  const active = (await kernel.activations.get(DRIVE_MODULE_ID)) === true
  // Switched off: the rail says "Not active" (its pages still open); Drive's port answers only
  // while Drive is on, so no storage line and no source sections then.
  if (!active)
    return {
      github: await github,
      drive: { name: manifest.name, active, storageUsed: null as string | null },
      sources: [],
      rootHref: null as string | null,
    }
  const drive = await driveFiles()
  const [githubData, storageBytes, sources, rootHref] = await Promise.all([
    github,
    drive.storageBytes(),
    drive.sourceRoots(actor),
    rootHrefOf(drive, actor, event.url.pathname),
  ])
  return {
    github: githubData,
    drive: { name: manifest.name, active, storageUsed: formatBytes(storageBytes) as string | null },
    sources,
    rootHref,
  }
}
