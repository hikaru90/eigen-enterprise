// The routes/ tree of an official module → route records (plan/phase-module-releases.md §9).
// Structure only: folder names and the SvelteKit file names; anything else SvelteKit allows but the
// module host does not (groups, optional params, matchers, universal loads) fails the build.
import { existsSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'

const ROUTE_FILES = new Set([
  '+page.svelte',
  '+page.server.ts',
  '+layout.svelte',
  '+layout.server.ts',
  '+server.ts',
])
const STATIC = /^[a-z0-9][a-z0-9._-]*$/
const PARAM = /^\[([a-zA-Z_][a-zA-Z0-9_]*)\]$/
const REST = /^\[\.\.\.([a-zA-Z_][a-zA-Z0-9_]*)\]$/

/**
 * @returns {{ pattern: string, dir: string, layouts: { server: string|null, svelte: string|null }[],
 *   page: { svelte: string, server: string|null } | null, endpoint: string|null }[]}
 */
export function scanRoutes(routesDir) {
  if (!existsSync(routesDir)) return []
  const out = []
  const visit = (dir, segments, layouts) => {
    const names = readdirSync(dir).sort()
    const has = (f) => names.includes(f)
    for (const name of names) {
      if (name.startsWith('+') && !ROUTE_FILES.has(name)) {
        throw new Error(
          `${path.join(dir, name)}: unsupported route file (allowed: ${[...ROUTE_FILES].join(', ')})`,
        )
      }
    }
    const here = {
      server: has('+layout.server.ts') ? path.join(dir, '+layout.server.ts') : null,
      svelte: has('+layout.svelte') ? path.join(dir, '+layout.svelte') : null,
    }
    const chain = here.server || here.svelte ? [...layouts, here] : layouts
    const pattern = `/${segments.join('/')}`
    if (has('+page.server.ts') && !has('+page.svelte'))
      throw new Error(`${dir}: +page.server.ts without +page.svelte`)
    const page = has('+page.svelte')
      ? {
          svelte: path.join(dir, '+page.svelte'),
          server: has('+page.server.ts') ? path.join(dir, '+page.server.ts') : null,
        }
      : null
    const endpoint = has('+server.ts') ? path.join(dir, '+server.ts') : null
    if (page || endpoint) {
      if (segments.length === 0) throw new Error(`${dir}: a module cannot own "/"`)
      out.push({ pattern, dir, layouts: chain, page, endpoint })
    }
    for (const name of names) {
      const p = path.join(dir, name)
      if (!statSync(p).isDirectory()) continue
      if (!STATIC.test(name) && !PARAM.test(name) && !REST.test(name)) {
        throw new Error(
          `${p}: unsupported route segment "${name}" (static, [param] or [...rest] only)`,
        )
      }
      if (REST.test(name) && readdirSync(p).some((n) => statSync(path.join(p, n)).isDirectory())) {
        throw new Error(`${p}: [...rest] must be the last segment`)
      }
      visit(p, [...segments, name], chain)
    }
  }
  visit(routesDir, [], [])
  return out
}

/** Does the pattern lie under the prefix? (`/m/hello` and `/m/hello/...`) */
export const underPrefix = (pattern, prefix) =>
  pattern === prefix || pattern.startsWith(`${prefix}/`)

/** File-name slug for a page's client entry: `/m/hello/[name]` → `m-hello-name`. */
export function entryName(pattern) {
  return pattern
    .slice(1)
    .replace(/\[\.\.\.([^\]]+)\]/g, 'rest-$1')
    .replace(/\[([^\]]+)\]/g, 'p-$1')
    .replace(/[^a-z0-9]+/gi, '-')
    .toLowerCase()
}

const EMBED_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/
const EMBED_FILES = new Set(['+embed.svelte', '+embed.server.ts'])

/**
 * The embeds/ folder of an official module (plan/phase-module-releases.md §11): one folder per
 * embed, `embeds/<name>/+embed.svelte` (required) and `+embed.server.ts` (load, actions; optional).
 * @returns {{ name: string, dir: string, svelte: string, server: string|null }[]}
 */
export function scanEmbeds(embedsDir) {
  if (!existsSync(embedsDir)) return []
  return readdirSync(embedsDir)
    .sort()
    .map((name) => {
      const dir = path.join(embedsDir, name)
      if (!statSync(dir).isDirectory())
        throw new Error(`${dir}: embeds/ holds one folder per embed`)
      if (!EMBED_NAME.test(name))
        throw new Error(`${dir}: embed name "${name}" must be lowercase letters, digits and dashes`)
      const files = readdirSync(dir)
      for (const f of files)
        if (f.startsWith('+') && !EMBED_FILES.has(f))
          throw new Error(
            `${path.join(dir, f)}: unsupported embed file (allowed: ${[...EMBED_FILES].join(', ')})`,
          )
      if (!files.includes('+embed.svelte')) throw new Error(`${dir}: +embed.svelte is missing`)
      return {
        name,
        dir,
        svelte: path.join(dir, '+embed.svelte'),
        server: files.includes('+embed.server.ts') ? path.join(dir, '+embed.server.ts') : null,
      }
    })
}
