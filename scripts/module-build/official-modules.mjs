// The ONE source of the official-module list (plan/phase-module-repos.md): every modules/<id>/ with a
// release.json, read and validated here. Specs and build scripts derive their lists from this instead
// of hand-writing them, so module-extraction waves never conflict on a list.
// No fallbacks: a malformed release.json, or one whose id is not its folder name, throws.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { officialModuleDesign, officialModuleMount, officialModulePublic } from '../../contracts/official-module.ts'

const REPO = path.resolve(import.meta.dirname, '../..')
export const MODULES_DIR = path.join(REPO, 'modules')

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/

/** modules/<id>/release.json (scripts/module-build/README.md). */
export const officialRelease = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
    version: z.string().regex(SEMVER),
    coreApi: z.string().min(1),
    mounts: z.array(officialModuleMount),
    /** Port names (<id>.<name>). */
    ports: z.array(z.string()).optional(),
    /** plan/phase-support.md §7: public visitor surface; `static` files live at `client/<name>` in the repo. */
    public: officialModulePublic.optional(),
    /** The module's own values for the kernel's design tokens (docs/design-system.md). */
    design: officialModuleDesign.optional(),
  })
  .strict()

/**
 * Read and validate `<dir>/release.json`; throws (naming the file) when it is missing or malformed.
 * @param {string} dir
 */
export function readOfficialRelease(dir) {
  const file = path.join(dir, 'release.json')
  if (!existsSync(file)) throw new Error(`${file} does not exist`)
  /** @type {unknown} */
  let raw
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'))
  } catch (e) {
    throw new Error(`${file}: not JSON (${e instanceof Error ? e.message : String(e)})`, { cause: e })
  }
  const parsed = officialRelease.safeParse(raw)
  if (!parsed.success) throw new Error(`${file}: invalid release.json: ${parsed.error.message}`)
  return parsed.data
}

/**
 * The official modules' ids, sorted by code unit (explicit, never the directory listing order).
 * Every listed one has a valid release.json whose id is its folder name.
 */
export function officialModuleIds() {
  const ids = readdirSync(MODULES_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(path.join(MODULES_DIR, d.name, 'release.json')))
    .map((d) => d.name)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  for (const id of ids) {
    const release = readOfficialRelease(path.join(MODULES_DIR, id))
    if (release.id !== id) {
      throw new Error(`modules/${id}/release.json: id "${release.id}" is not its folder name "${id}"`)
    }
  }
  return ids
}

/** The official modules' source dirs (modules/<id>/), in officialModuleIds() order. */
export function officialModuleDirs() {
  return officialModuleIds().map((id) => path.join(MODULES_DIR, id))
}
