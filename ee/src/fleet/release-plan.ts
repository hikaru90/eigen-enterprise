import { z } from 'zod'
import type { ClaimFiles } from './claims.ts'
import { releasePlanV1, type ReleasePlanV1 } from './protocol.ts'

/**
 * The planned update (feature `releasePlan`), as the last poll delivered it: which release installs by
 * itself on this box and when, for the people to read (os reads it from GET /v1/upgrade). Kept in one
 * file under ee's state dir (PATHS.fleetReleasePlan), written atomically; absent = nothing is planned.
 * It never installs anything: the desired `release` does.
 */

const planFileV1 = z.object({ version: z.literal(1), plan: releasePlanV1 }).strict()

/** The stored plan; null when there is no file. A file that doesn't parse throws, naming it. */
export async function readReleasePlan(f: Pick<ClaimFiles, 'readFile'>, path: string): Promise<ReleasePlanV1 | null> {
  const raw = await f.readFile(path)
  if (raw === null) return null
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch {
    throw new Error(`${path} is not JSON`)
  }
  const parsed = planFileV1.safeParse(json)
  if (!parsed.success) throw new Error(`${path} is not a release plan file: ${parsed.error.message}`)
  return parsed.data.plan
}

/**
 * Store the plan; null removes the file. Written only when it changed (returns whether it did).
 * An unreadable file is replaced by what the control plane just sent: the poll is the truth.
 */
export async function writeReleasePlan(f: ClaimFiles, path: string, plan: ReleasePlanV1 | null): Promise<boolean> {
  const have = await readReleasePlan(f, path).catch(() => undefined)
  if (plan === null) {
    if (have === null) return false
    await f.remove(path)
    return true
  }
  if (have && JSON.stringify(have) === JSON.stringify(plan)) return false
  await f.writeFile(path, JSON.stringify({ version: 1, plan }, null, 2) + '\n', 0o644)
  return true
}
