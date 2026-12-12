import type { DriveFilesPort } from '../../contracts/sdk/official/published/drive/ports'
import { getPort } from '$lib/module-host/ports'
import { loadDriveBundle, type DriveBundle } from '$lib/server/drive-files/drive-bundle-fixture'

/**
 * The official modules the brain eval reaches, now that they ship from their own repos
 * (modules.lock.json, plan/phase-module-repos.md; hikaru90/ee-mod-<id>): their verified bundles, of
 * which only the definition (manifest, tools, ports, start) is importable — never their services.
 * Drive is reached through its tools and its drive.files port. Steps that used another module's
 * service (co-workers, Messages, Calls, Calendar, Contacts) are not ported yet: they fail loud here.
 */

let drive: Promise<DriveBundle> | null = null

/** Drive's verified bundle with the host's context, its ports provided (loaded once). */
export function driveBundle(): Promise<DriveBundle> {
  drive ??= loadDriveBundle()
  return drive
}

/** Drive's drive.files port (readText, readFile …), from the bundle. */
export async function driveFiles(): Promise<DriveFilesPort & { readFile: DriveFilesPort['readFile'] }> {
  await driveBundle()
  return getPort<DriveFilesPort>('drive.files', { get: async () => true })
}

/** A step that used module `id`'s service: not reachable from the core any more. */
export function notPorted(id: 'coworkers' | 'messages' | 'calls' | 'calendar' | 'contacts', step: string): never {
  throw new Error(
    `evals/brain: ${step} used the ${id} module's service, which ships from its own repo (hikaru90/ee-mod-${id}, modules.lock.json) since module repos batch 2 and is not importable from the core. Port this step onto the module's registry tools (as the ee CLI reaches them) before running eval:brain.`,
  )
}
