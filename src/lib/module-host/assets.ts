import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { error, type RequestEvent } from '@sveltejs/kit'
import { MODULE_CSS_LAYERS, OFFICIAL_MODULE_CLIENT_DIR, UI_KIT_DIR } from '../../../contracts/official-module'
import { getLoadedModule, officialModulesReady } from './mount-table'
import { uiKitClientFile } from './ui-kit'

/**
 * `/_modules/<id>/<version>/client/<file>` (plan/phase-module-releases.md §9): a loaded module's
 * client files, immutable per version. Only the loaded version is served; anything else, any path
 * outside client/, and any file that isn't there is a 404.
 */
const TYPES: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
}

/**
 * The core's cascade-layer order plus `modules`, last. A module sheet carries only the utilities the
 * core lacks (scripts/module-build/build.mjs), e.g. `md:w-[260px]` beside the core's `w-full` on
 * one element. Within one layer the later sheet wins, and SvelteKit puts a page's <svelte:head>
 * links (the module sheet) before its own stylesheets, so in the shared `utilities` layer the core's
 * `w-full` beat the module's `md:w-[260px]` on every full page load. In a layer of their own after
 * `utilities`, a module's utilities win wherever they load. A bundle on the kernel's UI kit names its
 * layers itself (MODULE_CSS_LAYERS); only an older one's sheet is put into `modules` here.
 */
export const MODULE_CSS_LAYER_ORDER = MODULE_CSS_LAYERS

export async function GET(event: RequestEvent): Promise<Response> {
  const rest = event.params.path ?? ''
  const [id, version, ...file] = rest.split('/')
  if (id === UI_KIT_DIR) {
    const kit = uiKitClientFile(rest)
    if (!kit) throw error(404, 'Not Found')
    return immutable(await readFile(kit), TYPES['.js']!)
  }
  await officialModulesReady()
  const loaded = id ? getLoadedModule(id) : undefined
  if (!loaded || loaded.version !== version || file[0] !== OFFICIAL_MODULE_CLIENT_DIR || file.length < 2)
    throw error(404, 'Not Found')
  const clientDir = path.resolve(loaded.dir, OFFICIAL_MODULE_CLIENT_DIR)
  const full = path.resolve(loaded.dir, ...file)
  if (!full.startsWith(clientDir + path.sep)) throw error(404, 'Not Found')
  const type = TYPES[path.extname(full).toLowerCase()]
  if (!type) throw error(404, 'Not Found')
  let body: Buffer
  try {
    body = await readFile(full)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'EISDIR' || code === 'ENOTDIR') throw error(404, 'Not Found')
    throw err
  }
  if (type.startsWith('text/css') && !loaded.json.uiKit) {
    body = Buffer.from(`${MODULE_CSS_LAYER_ORDER}\n@layer modules {\n${body.toString('utf8')}\n}\n`, 'utf8')
  }
  return immutable(body, type)
}

function immutable(body: Buffer, type: string): Response {
  return new Response(new Uint8Array(body), {
    headers: {
      'content-type': type,
      'content-length': String(body.byteLength),
      'cache-control': 'public, max-age=31536000, immutable',
    },
  })
}
