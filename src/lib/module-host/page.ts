import type { RequestEvent, ServerLoadEvent } from '@sveltejs/kit'
import { error } from '@sveltejs/kit'
import {
  moduleShellFlags,
  officialModuleAssetUrl,
  OFFICIAL_MODULE_CLIENT_DIR,
  type IslandProps,
  type ModuleAction,
  type ModuleEvent,
  type ModuleShellFlags,
} from '../../../contracts/official-module'
import { refuseSwitchedOffPage } from '$lib/server/plugins/page-guard'
import { officialModulesReady, resolveRoute } from './mount-table'
import { uiKitUrlFor } from './ui-kit'

/**
 * The page host (plan/phase-module-releases.md §9): `load` and `actions` of every page forwarder
 * (`<prefix>/[...path]/+page.server.ts`). Whatever module the mount table holds for the URL
 * serves it; a URL no loaded module owns is a 404.
 */

/** What a forwarder page returns as `data.island`, rendered by `IslandHost.svelte`. */
export type { IslandPayload } from './embed-payload'
import type { IslandPayload } from './embed-payload'

type Data = Record<string, unknown>

const asData = (value: unknown, what: string): Data => {
  if (value === undefined || value === null) return {}
  if (typeof value !== 'object' || Array.isArray(value))
    throw new Error(
      `${what} returned ${Array.isArray(value) ? 'an array' : typeof value}; a load must return an object`,
    )
  return value as Data
}

const moduleEvent = (
  event: RequestEvent,
  params: Record<string, string>,
  parent?: () => Promise<Data>,
): ModuleEvent => ({ ...event, params, ...(parent ? { parent } : {}) }) as unknown as ModuleEvent

/**
 * A module load's event: a module event with the core load's own `depends`, so a module's
 * `depends(dep)` registers on the core page load and the client's `invalidate(dep)` reruns it.
 */
const moduleLoadEvent = (
  event: ServerLoadEvent,
  params: Record<string, string>,
  parent: () => Promise<Data>,
): ModuleEvent => ({ ...moduleEvent(event, params, parent), depends: event.depends })

const clientUrl = (id: string, version: string, file: string): string =>
  officialModuleAssetUrl(id, version, `${OFFICIAL_MODULE_CLIENT_DIR}/${file}`)

/**
 * §13: the shell flags a module page's load returned under `shell` (a fixed list,
 * `moduleShellFlags`): lifted into the core page data, where the nucleus layout reads them.
 * Anything else under `shell` fails the page loud; nothing else from module data reaches the shell.
 */
function shellFlags(data: Data, where: string): ModuleShellFlags {
  if (data.shell === undefined) return {}
  const parsed = moduleShellFlags.safeParse(data.shell)
  if (!parsed.success)
    throw new Error(
      `${where} returned shell ${JSON.stringify(data.shell)}: only ${Object.keys(moduleShellFlags.shape).join(', ')} (booleans) may be set`,
    )
  return parsed.data
}

export async function load(
  event: ServerLoadEvent,
): Promise<{ island: IslandPayload } & ModuleShellFlags> {
  // A switched-off module: its page is the switched-off page in the shell, no module code runs.
  refuseSwitchedOffPage(event.locals)
  await officialModulesReady()
  const resolved = resolveRoute(event.url.pathname, 'page')
  if (!resolved || !resolved.route.page) throw error(404, 'Not Found')
  const { module, route, params } = resolved
  const page = route.page as NonNullable<typeof route.page>
  const core = (await event.parent()) as Data
  const where = (i: number | 'page') =>
    `module ${module.id} route ${route.pattern} ${i === 'page' ? 'page' : `layout ${i}`} load`

  const layoutData: Data[] = []
  let merged: Data = {}
  for (const [i, layoutLoad] of route.layoutLoads.entries()) {
    const outer = merged
    const own = layoutLoad
      ? asData(
          await layoutLoad(moduleLoadEvent(event, params, async () => ({ ...core, ...outer }))),
          where(i),
        )
      : {}
    merged = { ...outer, ...own }
    layoutData.push(merged)
  }
  const layouts = merged
  const pageOwn = page.load
    ? asData(
        await page.load(moduleLoadEvent(event, params, async () => ({ ...core, ...layouts }))),
        where('page'),
      )
    : {}
  // §13: `shell` is for the core shell, never module data (in page.data it would hide the core's own `shell`).
  const { shell: shellData, ...data } = { ...layouts, ...pageOwn }
  const shell = shellFlags({ shell: shellData }, `module ${module.id} route ${route.pattern}`)
  const props: IslandProps = {
    data,
    layoutData,
    form: null,
    url: event.url.href,
    params,
    status: 200,
    route: route.pattern,
  }
  // page.data inside the module = the core's layout data + the module's (module keys win), as
  // SvelteKit gives a page; coreData reaches the server render only, never the payload.
  const { html, head } = page.render({ ...props, coreData: core })
  return {
    ...shell,
    island: {
      id: module.id,
      version: module.version,
      client: clientUrl(module.id, module.version, page.client),
      uiKit: uiKitUrlFor(module.json),
      css: module.json.css.map((file) => clientUrl(module.id, module.version, file)),
      html,
      head,
      props,
    },
  }
}

/**
 * Every action name dispatches to the module route's action of that name. Mirrors SvelteKit for a
 * page of its own: a page with no actions answers 405, an unknown name 404. `ownKeys` is empty so
 * SvelteKit's "default and named actions together" check never trips on the Proxy itself; a module
 * that mixes them is refused by its own build.
 */
export const actions: Record<string, (event: RequestEvent) => Promise<unknown>> = new Proxy(
  {},
  {
    get: (_target, name) => {
      if (typeof name !== 'string') return undefined
      return async (event: RequestEvent) => {
        await officialModulesReady()
        const resolved = resolveRoute(event.url.pathname, 'page')
        if (!resolved || !resolved.route.page) throw error(404, 'Not Found')
        const moduleActions = resolved.route.page.actions
        if (!moduleActions)
          throw error(405, 'POST method not allowed. No form actions exist for this page')
        const action: ModuleAction | undefined = Object.hasOwn(moduleActions, name)
          ? moduleActions[name]
          : undefined
        if (!action) throw error(404, `No action with name '${name}' found`)
        return action(moduleEvent(event, resolved.params))
      }
    },
    has: () => true,
    ownKeys: () => [],
  },
)

export { moduleEvent }
