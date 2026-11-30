import type { LayoutServerLoad } from './$types'
import { error, redirect } from '@sveltejs/kit'
import { userCapabilities } from '$lib/server/auth/require-capability'
import { appKernel } from '$lib/server/boot'
import { DRIVE_MODULE_ID, driveService, formatBytes, requestActor } from '$lib/server/drive'
import { count, eq } from 'drizzle-orm'
import { repoSources } from '$lib/server/db/repos.schema'

/** The GitHub repos module's id (an official module; the core never imports it). */
const REPOS_MODULE_ID = 'repos'

/**
 * How many repos sync into Drive (the repos module's tokens' enabled repos), read from the tables
 * the core schema keeps for it: the Drive header shows this on every Drive page, whether or not the
 * module is switched on, as before it moved out of the core.
 */
async function connectedRepoCount(): Promise<number> {
  const { appDbAsyncLocal, appSql, createScopedDrizzle } = await import('$lib/server/db')
  const db = appDbAsyncLocal.getStore() ?? createScopedDrizzle(appSql)
  const [row] = await db
    .select({ n: count() })
    .from(repoSources)
    .where(eq(repoSources.enabled, true))
  return row?.n ?? 0
}

/**
 * The Drive area (D1): one header with My drive · Shared with me · Trash and
 * the storage the company's files take on disk; plus one section per
 * read-only source root the person can open (e.g. GitHub), by its name. Drive is a system module; its
 * status comes from the activation the kernel gates its tools on.
 * `github` (Drive → GitHub, the repos settings): only for people who may
 * connect repos (repos.manage) while the GitHub repos plugin is registered —
 * with how many repos are connected, for the button's label; null otherwise.
 */
export const load: LayoutServerLoad = async (event) => {
  if (!event.locals.user) throw redirect(302, '/login')
  const kernel = await appKernel()
  const manifest = kernel.modules.get(DRIVE_MODULE_ID)
  if (!manifest) throw error(404, 'No such module')
  const active = (await kernel.activations.get(DRIVE_MODULE_ID)) === true
  const drive = await driveService()
  const capabilities = await userCapabilities(event.locals.user.id)
  const github =
    capabilities['repos.manage'] && kernel.modules.get(REPOS_MODULE_ID)
      ? { connectedRepos: await connectedRepoCount() }
      : null
  return {
    github,
    drive: { name: manifest.name, active, storageUsed: formatBytes(await drive.storageBytes()) },
    sources: await drive.sourceRoots(requestActor(event)),
  }
}
