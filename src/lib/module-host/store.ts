import type postgres from 'postgres'
import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  officialModuleId,
  officialModuleVersion,
  OFFICIAL_MODULE_JSON,
} from '../../../contracts/official-module'

/**
 * Where official-module bundles live and which version runs (plan/phase-module-releases.md §9).
 *
 * Bundles: `<root>/<id>/<version>/` with root = `${process.cwd()}/modules-dist` (the core release
 * ships it), and `<root>/DISTRIBUTION.json` = {"modules": {"<id>": "<version>"}} naming the
 * default versions. Fixed layout, no env override.
 *
 * Installed (downloaded) bundles: `$EE_STATE_DIR/official-modules/<id>/<version>/`, written by
 * kernel.module_release_install after the release's signature and sha256 check (verify.ts). That
 * root also holds a `node_modules` link to the running core's node_modules, so a bundle's bare
 * imports (zod, …) resolve from the core exactly as they do under modules-dist/.
 *
 * Record: kernel_official_modules (id, version, previous_version, installed_at, installed_by).
 * Boot loads the recorded version of a module when a row exists, else the DISTRIBUTION one; a core
 * that ships a version newer than anything recorded wins over the record (bootVersion).
 */

export const OFFICIAL_MODULES_DIST = 'modules-dist'
export const DISTRIBUTION_JSON = 'DISTRIBUTION.json'

export const defaultDistRoot = (): string => join(process.cwd(), OFFICIAL_MODULES_DIST)

export const OFFICIAL_MODULES_STATE = 'official-modules'

/** `$EE_STATE_DIR/official-modules`, or null on a server that does not run under ee (nothing can be installed there). */
export const defaultInstalledRoot = (
  env: Record<string, string | undefined> = process.env,
): string | null => {
  const state = env.EE_STATE_DIR?.trim()
  return state ? join(state, OFFICIAL_MODULES_STATE) : null
}

export const bundleDir = (root: string, id: string, version: string): string =>
  join(root, id, version)

/** The DISTRIBUTION map, or null when the root does not exist (no official modules shipped yet). */
export async function readDistribution(root: string): Promise<Record<string, string> | null> {
  if (!existsSync(root)) return null
  const path = join(root, DISTRIBUTION_JSON)
  let raw: unknown
  try {
    raw = JSON.parse(await readFile(path, 'utf8'))
  } catch (err) {
    throw new Error(
      `${path} cannot be read as JSON (${root} exists, so it must name the default module versions): ${(err as Error).message}`,
      { cause: err },
    )
  }
  const modules = (raw as { modules?: unknown })?.modules
  if (typeof modules !== 'object' || modules === null || Array.isArray(modules))
    throw new Error(`${path} must be {"modules": {"<id>": "<version>"}}`)
  const out: Record<string, string> = {}
  for (const [id, version] of Object.entries(modules)) {
    if (!officialModuleId.safeParse(id).success)
      throw new Error(`${path}: "${id}" is not a module id`)
    if (!officialModuleVersion.safeParse(version).success)
      throw new Error(`${path}: ${id} has version "${String(version)}", not MAJOR.MINOR.PATCH`)
    out[id] = version as string
  }
  return out
}

/** The versions of `id` that have a bundle (a module.json) under root, sorted by semver. */
export async function availableVersions(root: string, id: string): Promise<string[]> {
  const dir = join(root, id)
  if (!existsSync(dir)) return []
  const entries = await readdir(dir, { withFileTypes: true })
  return entries
    .filter(
      (e) =>
        e.isDirectory() &&
        officialModuleVersion.safeParse(e.name).success &&
        existsSync(join(dir, e.name, OFFICIAL_MODULE_JSON)),
    )
    .map((e) => e.name)
    .sort(compareSemver)
}

export function compareSemver(a: string, b: string): number {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i]
  return 0
}

export type OfficialModuleRecord = {
  id: string
  version: string
  previousVersion: string | null
  installedAt: Date
  installedBy: string | null
}

/**
 * The version of a module boot runs. A version installed or rolled back to by hand stays, until the
 * core ships one newer than both that version and the one it was swapped with: else a module once
 * updated by hand would never get the versions later eigenEnterprise releases bring, and a version
 * someone went back from would return with the next restart. The record itself is left as it is, so an
 * older core (a rollback of eigenEnterprise) runs the version it recorded again.
 */
export function bootVersion(
  record: Pick<OfficialModuleRecord, 'version' | 'previousVersion'> | null,
  shipped: string | null,
): string | null {
  if (!record) return shipped
  if (shipped === null) return record.version
  const known = [record.version, record.previousVersion].filter((v): v is string => v !== null)
  return known.every((v) => compareSemver(shipped, v) > 0) ? shipped : record.version
}

// installed_at is a Date on a plain pool, but text on the app's pool: drizzle's postgres-js driver
// turns the timestamp parsers off on the client it wraps (appSql is shared with it).
type Row = {
  id: string
  version: string
  previous_version: string | null
  installed_at: Date | string
  installed_by: string | null
}
const toRecord = (r: Row): OfficialModuleRecord => {
  const installedAt = new Date(r.installed_at)
  if (Number.isNaN(installedAt.getTime()))
    throw new Error(
      `kernel_official_modules row ${r.id}: installed_at ${JSON.stringify(r.installed_at)} is not a time`,
    )
  return {
    id: r.id,
    version: r.version,
    previousVersion: r.previous_version,
    installedAt,
    installedBy: r.installed_by,
  }
}

export function officialModuleStore(sql: postgres.Sql) {
  return {
    async list(): Promise<OfficialModuleRecord[]> {
      return (await sql<Row[]>`SELECT * FROM kernel_official_modules ORDER BY id`).map(toRecord)
    },
    async get(id: string): Promise<OfficialModuleRecord | null> {
      const [row] = await sql<Row[]>`SELECT * FROM kernel_official_modules WHERE id = ${id}`
      return row ? toRecord(row) : null
    },
    async record(input: {
      id: string
      version: string
      previousVersion: string | null
      installedBy: string | null
    }): Promise<void> {
      await sql`
        INSERT INTO kernel_official_modules (id, version, previous_version, installed_at, installed_by)
        VALUES (${input.id}, ${input.version}, ${input.previousVersion}, now(), ${input.installedBy})
        ON CONFLICT (id) DO UPDATE SET
          version = EXCLUDED.version,
          previous_version = EXCLUDED.previous_version,
          installed_at = EXCLUDED.installed_at,
          installed_by = EXCLUDED.installed_by
      `
    },
  }
}
export type OfficialModuleStore = ReturnType<typeof officialModuleStore>
