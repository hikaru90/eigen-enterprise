import { join } from 'node:path'
import { readModulesLock } from '../../../scripts/modules-lock-file.mjs'

/**
 * Which official modules are extracted into their own repos: the `repo` of each modules.lock.json
 * entry (`<owner>/ee-mod-<id>`, scripts/modules-lock-file.mjs, the one schema). kernel.module_release_*
 * read such a module's releases from that repo (tags v<version>) and every other module's from the
 * box's release source (mod/<id>/v<version>). The lock decides; there is no fallback between the two.
 *
 * The app reads the lock its release shipped (scripts/release.sh stages modules.lock.json next to
 * package.json, the app's working directory). A missing or malformed lock is an error, never "none".
 */
export function readModuleRepos(file = join(process.cwd(), 'modules.lock.json')): Map<string, string> {
  return new Map(readModulesLock(file).map((e: { id: string; repo: string }) => [e.id, e.repo]))
}
