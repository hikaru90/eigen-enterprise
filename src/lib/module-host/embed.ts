import type { RequestEvent } from '@sveltejs/kit'
import { error } from '@sveltejs/kit'
import {
  officialModuleAssetUrl,
  OFFICIAL_MODULE_CLIENT_DIR,
  type IslandProps,
  type ModuleAction,
  type ModuleEmbedEntry,
} from '../../../contracts/official-module'
import { getLoadedModule, officialModulesReady, type LoadedModule } from './mount-table'
import { uiKitUrlFor } from './ui-kit'
import { moduleEvent } from './page'
import { boundModuleActivations } from './ports'

/**
 * Embeds (plan/phase-module-releases.md §11): one module's island placed inside another page.
 * A host page's load calls `loadEmbed(event, '<id>.<name>')` and its page renders
 * `<ModuleEmbed embed={data.…} />`. The embed's form actions post to `/_embed/<id>/<name>?/<action>`
 * (`src/routes/(nucleus)/_embed/[id]/[name]`), dispatched by `embedActions`.
 */

/** What `loadEmbed` returns: an island payload plus the embed's global name (types: ./embed-payload). */
export type { EmbedPayload } from './embed-payload'
import type { EmbedPayload } from './embed-payload'

type Data = Record<string, unknown>

const EMBED_NAME = /^([a-z][a-z0-9]*(?:-[a-z0-9]+)*)\.([a-z][a-z0-9]*(?:-[a-z0-9]+)*)$/

/** The loaded, switched-on module's embed `name`, or null (not loaded, off, no such embed). */
async function liveEmbed(
  id: string,
  name: string,
): Promise<{ module: LoadedModule; embed: ModuleEmbedEntry } | null> {
  await officialModulesReady()
  const module = getLoadedModule(id)
  if (!module) return null
  if (!(await boundModuleActivations().get(id))) return null
  const embed = module.definition.embeds?.find((e) => e.name === name)
  return embed ? { module, embed } : null
}

const clientUrl = (id: string, version: string, file: string): string =>
  officialModuleAssetUrl(id, version, `${OFFICIAL_MODULE_CLIENT_DIR}/${file}`)

/**
 * The embed `fullName` (`<id>.<name>`) rendered for the host page of `event`: its load runs with
 * the host's event (URL, params; `parent()` = the host's layout data), its server render gets the
 * host's layout data as `page.data` like a module page. Null when the module is not loaded or is
 * switched off: nothing renders, as with a switched-off plugin. An embed the loaded module does not
 * have is a programming error and throws.
 */
export async function loadEmbed(
  event: RequestEvent,
  fullName: string,
): Promise<EmbedPayload | null> {
  const parsed = EMBED_NAME.exec(fullName)
  if (!parsed) throw new Error(`embed "${fullName}": an embed is named <module id>.<name>`)
  const [, id, name] = parsed
  await officialModulesReady()
  const loadedModule = getLoadedModule(id)
  if (loadedModule && !loadedModule.definition.embeds?.some((e) => e.name === name))
    throw new Error(`module ${id} ${loadedModule.version} has no embed "${name}"`)
  const live = await liveEmbed(id, name)
  if (!live) return null
  const { module, embed } = live
  const parent =
    'parent' in event && typeof (event as { parent?: unknown }).parent === 'function'
      ? (event as unknown as { parent: () => Promise<Data> }).parent
      : async () => ({})
  const core = await parent()
  const own = embed.load
    ? await embed.load(moduleEvent(event, event.params as Record<string, string>, parent))
    : {}
  if (own !== undefined && own !== null && (typeof own !== 'object' || Array.isArray(own)))
    throw new Error(
      `embed ${fullName} load returned ${Array.isArray(own) ? 'an array' : typeof own}; a load must return an object`,
    )
  const props: IslandProps = {
    data: (own ?? {}) as Data,
    layoutData: [],
    form: null,
    url: event.url.href,
    // A plain copy: the payload must not carry the host's tracked params object.
    params: { ...(event.params as Record<string, string>) },
    status: 200,
  }
  const { html, head } = embed.render({ ...props, coreData: core })
  return {
    id: module.id,
    version: module.version,
    client: clientUrl(module.id, module.version, embed.client),
    uiKit: uiKitUrlFor(module.json),
    css: module.json.css.map((file) => clientUrl(module.id, module.version, file)),
    html,
    head,
    props,
    embed: fullName,
  }
}

/**
 * The `/_embed/[id]/[name]` route's actions: any action name dispatches to the embed's action of
 * that name, with the same answers as a module page (page.ts): no such module/embed (or switched
 * off) 404, an embed without actions 405, an unknown name 404. The action's `params` are empty
 * (the host page's params are not part of the post).
 */
export const embedActions: Record<string, (event: RequestEvent) => Promise<unknown>> = new Proxy(
  {},
  {
    get: (_target, actionName) => {
      if (typeof actionName !== 'string') return undefined
      return async (event: RequestEvent) => {
        const { id, name } = event.params as { id?: string; name?: string }
        const live = id && name ? await liveEmbed(id, name) : null
        if (!live) throw error(404, 'Not Found')
        const own = live.embed.actions
        if (!own) throw error(405, 'POST method not allowed. No form actions exist for this embed')
        const action: ModuleAction | undefined = Object.hasOwn(own, actionName)
          ? own[actionName]
          : undefined
        if (!action) throw error(404, `No action with name '${actionName}' found`)
        return action(moduleEvent(event, {}))
      }
    },
    has: () => true,
    ownKeys: () => [],
  },
)
