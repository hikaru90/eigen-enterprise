import type { PublicSurface } from '../../../contracts/sdk/official/public'
import type { ModuleRoute, OfficialModuleDefinition, OfficialModuleJson } from '../../../contracts/official-module'

/**
 * The live table of loaded official modules (plan/phase-module-releases.md §9): which module
 * version owns which URL. The loader writes it (a swap replaces a module's entry in one step);
 * the page host, the endpoint host and the asset route read it. In-process state, one per server.
 */
export type LoadedModule = {
  id: string
  version: string
  json: OfficialModuleJson
  /** Absolute path of the bundle directory (module.json, server.mjs, client/, migrations/). */
  dir: string
  definition: OfficialModuleDefinition
  /** plan/phase-support.md §7: the public visitor surface this version built (src/lib/module-host/public.ts). */
  publicSurface?: PublicSurface
}

export type ResolvedRoute = { module: LoadedModule; route: ModuleRoute; params: Record<string, string> }

const loaded = new Map<string, LoadedModule>()

/**
 * Settles when boot has loaded the official modules (or chose not to), so a request that arrives
 * while they load waits instead of getting a 404 for a page that exists. Boot calls
 * markOfficialModulesReady; a failed app boot calls failOfficialModules, and waiting requests fail loud.
 */
let settle: { resolve: () => void; reject: (err: unknown) => void }
let settled = false
let failure: unknown = null
let ready = pending()
function pending(): Promise<void> {
  settled = false
  failure = null
  const p = new Promise<void>((resolve, reject) => {
    settle = {
      resolve: () => {
        settled = true
        resolve()
      },
      reject: (err) => {
        settled = true
        failure = err ?? new Error('the app boot failed')
        reject(err)
      },
    }
  })
  p.catch(() => {}) // observed by officialModulesReady callers; never an unhandled rejection
  return p
}
export function officialModulesReady(): Promise<void> {
  return ready
}
/** Where the load stands right now, for the release gate (/api/health), which answers instead of waiting. */
export function officialModulesState(): { state: 'loading' | 'ready' } | { state: 'failed'; error: unknown } {
  if (!settled) return { state: 'loading' }
  return failure === null ? { state: 'ready' } : { state: 'failed', error: failure }
}
export function markOfficialModulesReady(): void {
  settle.resolve()
}
export function failOfficialModules(err: unknown): void {
  settle.reject(err)
}
/**
 * A boot is about to load the official modules: from now on officialModulesReady waits for THAT
 * load. Only a re-composed boot changes anything (dev: Vite re-evaluates the server code in the same
 * process and this file can keep its state); while the first load is still pending it is a no-op.
 */
export function officialModulesLoading(): void {
  if (settled) ready = pending()
}

/**
 * Two modules may not mount the same prefix of one kind. One module may mount inside another's
 * prefix (repos' /drive/github inside Drive's /drive): resolveRoute gives a URL to the longest
 * prefix that holds it, so the inner module owns its part and the outer one the rest.
 */
export function setLoadedModule(m: LoadedModule): void {
  for (const other of loaded.values()) {
    if (other.id === m.id) continue
    for (const a of m.json.mounts)
      for (const b of other.json.mounts)
        if (a.kind === b.kind && a.prefix === b.prefix)
          throw new Error(`module ${m.id} mounts ${a.prefix} (${a.kind}), which is also mounted by module ${other.id}`)
  }
  loaded.set(m.id, m)
}

export function removeLoadedModule(id: string): void {
  loaded.delete(id)
}

export function getLoadedModule(id: string): LoadedModule | undefined {
  return loaded.get(id)
}

export function listLoadedModules(): LoadedModule[] {
  return [...loaded.values()].sort((a, b) => a.id.localeCompare(b.id))
}

/** Test seam: forget every module; the table counts as ready. */
export function clearLoadedModules(): void {
  loaded.clear()
  ready = Promise.resolve()
  settled = true
  failure = null
}

const isUnder = (path: string, prefix: string): boolean => path === prefix || path.startsWith(`${prefix}/`)

/**
 * The module route for `pathname`: the module whose mount of `kind` is the longest prefix of it,
 * then its best matching route (static segment > `[param]` > `[...rest]`, left to right).
 */
export function resolveRoute(pathname: string, kind: 'page' | 'api'): ResolvedRoute | null {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  let owner: LoadedModule | null = null
  let ownerLen = -1
  for (const m of loaded.values())
    for (const mount of m.json.mounts)
      if (mount.kind === kind && isUnder(path, mount.prefix) && mount.prefix.length > ownerLen) {
        owner = m
        ownerLen = mount.prefix.length
      }
  if (!owner) return null
  let best: { route: ModuleRoute; params: Record<string, string>; rank: number[] } | null = null
  for (const route of owner.definition.routes) {
    if (kind === 'page' ? !route.page : !route.endpoint) continue
    const hit = matchPattern(route.pattern, path)
    if (!hit) continue
    if (!best || compareRank(hit.rank, best.rank) > 0) best = { route, params: hit.params, rank: hit.rank }
  }
  return best ? { module: owner, route: best.route, params: best.params } : null
}

/** Params of `pathname` under a SvelteKit-style `pattern`, with a rank (higher = more specific), or null. */
export function matchPattern(pattern: string, pathname: string): { params: Record<string, string>; rank: number[] } | null {
  const want = pattern.split('/').filter(Boolean)
  const got = pathname.split('/').filter(Boolean)
  const params: Record<string, string> = {}
  const rank: number[] = []
  for (let i = 0; i < want.length; i++) {
    const seg = want[i]
    const rest = /^\[\.\.\.([a-zA-Z_]\w*)\]$/.exec(seg)
    if (rest) {
      if (i !== want.length - 1) throw new Error(`route ${pattern}: [...${rest[1]}] must be the last segment`)
      params[rest[1]] = got.slice(i).map(decodeURIComponent).join('/')
      rank.push(0)
      return { params, rank }
    }
    if (i >= got.length) return null
    const param = /^\[([a-zA-Z_]\w*)\]$/.exec(seg)
    if (param) {
      params[param[1]] = decodeURIComponent(got[i])
      rank.push(1)
    } else if (seg === got[i]) rank.push(2)
    else return null
  }
  return got.length === want.length ? { params, rank } : null
}

function compareRank(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? -1) - (b[i] ?? -1)
    if (d !== 0) return d
  }
  return 0
}
