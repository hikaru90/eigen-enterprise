import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  OFFICIAL_MODULE_ASSET_PREFIX,
  UI_KIT_DIR,
  uiKitDescription,
  uiKitProblem,
  type OfficialModuleJson,
  type UiKit,
  type UiKitDescription,
} from '../../../contracts/official-module'
import { defaultDistRoot } from './store'

/**
 * The kernel's UI kit as the running app serves it (scripts/module-build/ui-kit.mjs builds it into
 * modules-dist/_ui-kit/): Svelte and every kit component, one copy for all modules. The design of a module
 * page is therefore this core's, whatever core the module was built against.
 */
export type ServedUiKit = {
  dir: string
  description: UiKitDescription
  /** Where the browser loads it: immutable, named by its content. */
  clientUrl: string
}

const CLIENT_FILE = 'client.js'
const served = new Map<string, ServedUiKit>()

/** The kit under `distRoot`; throws when the release has none (every release builds it). */
export function servedUiKit(distRoot: string = defaultDistRoot()): ServedUiKit {
  const known = served.get(distRoot)
  if (known) return known
  const dir = join(distRoot, UI_KIT_DIR)
  let raw: string
  try {
    raw = readFileSync(join(dir, 'kit.json'), 'utf8')
  } catch (err) {
    throw new Error(
      `this core has no UI kit at ${dir}: run node scripts/module-build/build.mjs --ui-kit (${(err as Error).message})`,
      { cause: err },
    )
  }
  const description = uiKitDescription.parse(JSON.parse(raw))
  const kit = {
    dir,
    description,
    clientUrl: `${OFFICIAL_MODULE_ASSET_PREFIX}/${UI_KIT_DIR}/${description.clientSha256.slice(0, 16)}/${CLIENT_FILE}`,
  }
  served.set(distRoot, kit)
  return kit
}

/** The kit's client file for a `/_modules/_ui-kit/<tag>/client.js` path, or null when that is not this core's. */
export function uiKitClientFile(rest: string): string | null {
  const kit = servedUiKit()
  return `${OFFICIAL_MODULE_ASSET_PREFIX}/${rest}` === kit.clientUrl ? join(kit.dir, CLIENT_FILE) : null
}

/** The kit URL a module's islands need; undefined for a bundle from before the kit, which carries its own copy. */
export const uiKitUrlFor = (json: Pick<OfficialModuleJson, 'uiKit'>): string | undefined =>
  json.uiKit ? servedUiKit().clientUrl : undefined

/** Throws when `json`'s bundle cannot run on the kit under `distRoot`. */
export function checkUiKit(json: OfficialModuleJson, distRoot?: string): void {
  if (!json.uiKit) return
  const problem = uiKitProblem(json.uiKit, servedUiKit(distRoot).description)
  if (problem)
    throw new Error(`module ${json.id} ${json.version} ${problem}; rebuild the module against this core. It was not loaded`)
}

/** The server half; the host surface must be set first (the kit reads it). `token`: one instance per surface. */
export async function importServerUiKit(token: string, distRoot?: string): Promise<UiKit> {
  const url = `${pathToFileURL(join(servedUiKit(distRoot).dir, 'server.mjs')).href}?surface=${token}`
  const { uiKit } = (await import(/* @vite-ignore */ url)) as { uiKit: UiKit }
  return uiKit
}
