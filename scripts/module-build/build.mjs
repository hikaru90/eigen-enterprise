#!/usr/bin/env node
// The official-module build (plan/phase-module-releases.md §9; README.md here):
//   node scripts/module-build/build.mjs <dir-or-id> [--out <dist root>]
//   node scripts/module-build/build.mjs --all [--out <dist root>]          (the UI kit too)
//   node scripts/module-build/build.mjs --ui-kit [<dir-or-id>…] [--out …]  the kernel's UI kit → <dist root>/_ui-kit/
// writes <dist root>/<id>/<version>/{module.json, server.mjs, client/, migrations/} and updates
// <dist root>/DISTRIBUTION.json. Default dist root: modules-dist/ at the repo root.
import { execFileSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  realpathSync,
  mkdirSync,
  statSync,
  copyFileSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { compile as twCompile, optimize as twOptimize } from '@tailwindcss/node'
import { Scanner } from '@tailwindcss/oxide'
import { build as viteBuild } from 'vite'
import {
  MODULE_HTTP_METHODS,
  OFFICIAL_MODULE_CLIENT_DIR,
  MODULE_CSS_LAYERS,
  OFFICIAL_MODULE_FORMAT,
  officialModuleAssetUrl,
  UI_KIT_CORE_API,
  UI_KIT_DIR,
  UI_KIT_FORMAT,
  officialModuleJson,
} from '../../contracts/official-module.ts'
import { readOfficialRelease } from './official-modules.mjs'
import { scanEmbeds, scanRoutes, underPrefix } from './routes.mjs'
import {
  CLIENT_BRIDGES,
  CLIENT_CORE_REDIRECTS,
  CLIENT_SHIMS,
  SERVER_SHIMS,
  REPO,
  SRC_LIB,
  isHostSpecifier,
  isSdkSpecifier,
  isServerExternal,
  moduleDirs,
  resolveFile,
  sdkFileOf,
  sdkRoot,
} from './rules.mjs'
import { lockSha, readLock } from './surface.mjs'
import { lockedWithSource, readModulesLock } from '../modules-lock.mjs'
import { UI_CORE_DIR } from '../sdk-vendor.mjs'
import {
  SVELTE_VERSION,
  UI_KIT_SPECIFIERS,
  asIslandFactory,
  asUiKitFactory,
  checkLiveBindings,
  sha256Of,
  uiKitEntrySource,
  uiKitImports,
  usedLists,
} from './ui-kit.mjs'

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const CORE_CSS = path.join(REPO, 'src/routes/layout.css')
const SHIMS = path.join(SRC_LIB, 'module-kit/shims')
const HOST_PREFIX = '\0eigen-host:'
const js = JSON.stringify

/** Find a module's source dir: a path, or an id under modules/. */
export function resolveModuleDir(arg) {
  const asPath = path.resolve(arg)
  if (existsSync(path.join(asPath, 'release.json'))) return asPath
  const asId = path.join(REPO, 'modules', arg)
  if (existsSync(path.join(asId, 'release.json'))) return asId
  throw new Error(
    `no official module at "${arg}" (expected <dir>/release.json or modules/${arg}/release.json)`,
  )
}

/** A module's release.json, validated by the one schema (official-modules.mjs); throws when malformed. */
function readRelease(dir) {
  return readOfficialRelease(dir)
}

/** Migrations: NNNN_name.sql files must be exactly the journal's tags, in order. */
function readMigrations(dir) {
  const mdir = path.join(dir, 'migrations')
  if (!existsSync(mdir)) return []
  const journal = JSON.parse(readFileSync(path.join(mdir, 'meta/_journal.json'), 'utf8'))
  const tags = journal.entries.map((e, i) => {
    if (e.idx !== i) throw new Error(`${mdir}/meta/_journal.json: entry ${i} has idx ${e.idx}`)
    return e.tag
  })
  const files = readdirSync(mdir)
    .filter((f) => f.endsWith('.sql'))
    .map((f) => f.slice(0, -4))
    .sort()
  if (files.join(',') !== tags.join(',')) {
    throw new Error(`${mdir}: .sql files [${files}] do not match the journal tags [${tags}]`)
  }
  return tags
}

/**
 * The commit a bundle is built from (module.json `commit`). EE_BUILD_COMMIT names it explicitly —
 * scripts/release.sh builds inside a container that has the source files but no .git — else the
 * repo's HEAD. Neither → a loud error, never a made-up commit.
 */
export function buildCommit(env = process.env, head = () => execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO, encoding: 'utf8' }).trim()) {
  const given = env.EE_BUILD_COMMIT?.trim()
  if (given) {
    if (!/^[0-9a-f]{40}$/.test(given)) throw new Error(`EE_BUILD_COMMIT must be a 40-hex commit, got ${JSON.stringify(given)}`)
    return given
  }
  try {
    return head()
  } catch (err) {
    throw new Error('module build: no commit to record — set EE_BUILD_COMMIT (no .git here) or build inside the repo', { cause: err })
  }
}

function gitHead() {
  return buildCommit()
}

/** A client entry (`IslandClientEntry`) for one island root: a page's or an embed's. */
const clientEntrySource = (rootFile) =>
  [
    `import { hydrate as svelteHydrate, unmount } from 'svelte'`,
    `import Root from ${js(rootFile)}`,
    `import { island, islandHost, setIslandHost } from 'eigen-ui-kit/island'`,
    `/** IslandClientEntry (contracts/official-module.ts). */`,
    `export function hydrate(target, props, host) {`,
    `  setIslandHost(host)`,
    `  island.coreData = islandHost().coreData()`,
    `  island.props = props`,
    `  const app = svelteHydrate(Root, { target, props: { get island() { return island.props } } })`,
    `  return {`,
    `    update(next) { island.coreData = islandHost().coreData(); island.props = next },`,
    `    destroy() { unmount(app) },`,
    `  }`,
    `}`,
    '',
  ].join('\n')

// A module with its own design tokens (release.json `design`): its dialogs, menus and popovers open in a
// container of its own at the end of <body>, so they carry the tokens too.
const DESIGN_IMPORT = "  import { BitsConfig } from 'bits-ui'\n  import { onDestroy } from 'svelte'"
const designWrap = (release) =>
  release.design ? ['<BitsConfig defaultPortalTo={portal}>', '</BitsConfig>'] : ['', '']
const designScript = (release) => [
  "  const portal = typeof document === 'undefined' ? undefined : document.createElement('div')",
  '  if (portal) {',
  "    portal.style.display = 'contents'",
  `    portal.dataset.islandPortal = ${js(release.id)}`,
  '    document.body.append(portal)',
  '    onDestroy(() => portal.remove())',
  '  }',
]

/** Generated sources: island roots, client entries, the server entry. */
function generate(dir, routes, embeds, gen, release) {
  const officialPath = path.join(dir, 'official.ts')
  if (!existsSync(officialPath)) throw new Error(`${dir}/official.ts is missing`)
  const server = [
    `import official from ${js(officialPath)}`,
    `import { render } from 'svelte/server'`,
    `import { withRenderProps } from 'eigen-ui-kit/render-props'`,
    `const METHODS = ${js(MODULE_HTTP_METHODS)}`,
    `const renderWith = (Root) => (props) => withRenderProps(props, () => { const { coreData: _core, ...island } = props; const r = render(Root, { props: { island } }); return { html: r.body, head: r.head } })`,
    // A page's server render always shows its own route (the client learns it from the core's payload, props.route).
    `const renderPage = (Root, route) => { const r = renderWith(Root); return (props) => r({ ...props, route }) }`,
    `const endpointOf = (mod, file) => { const out = {}; for (const m of METHODS) if (typeof mod[m] === 'function') out[m] = mod[m]; if (!Object.keys(out).length) throw new Error(file + ': exports no HTTP method'); return out }`,
    `const loadOf = (mod, file) => { if (mod.load !== undefined && typeof mod.load !== 'function') throw new Error(file + ': load is not a function'); return mod.load ?? null }`,
    `const actionsOf = (mod, file) => { const a = mod.actions; if (a === undefined) return undefined; if (!a || typeof a !== 'object' || Object.values(a).some((f) => typeof f !== 'function')) throw new Error(file + ': actions must be an object of functions'); return a }`,
    `if (!official || typeof official.tools !== 'function' || !official.manifest) throw new Error(${js(`${officialPath}: default export must be { manifest, tools(ctx), start?, stop? }`)})`,
    `if ('routes' in official) throw new Error(${js(`${officialPath}: routes come from routes/, not official.ts`)})`,
    `if ('embeds' in official) throw new Error(${js(`${officialPath}: embeds come from embeds/, not official.ts`)})`,
  ]
  const clientEntries = {}
  const routeExprs = []
  let n = 0
  const imp = (file, star) => {
    const name = `m${n++}`
    server.push(star ? `import * as ${name} from ${js(file)}` : `import ${name} from ${js(file)}`)
    return name
  }
  // One island root and one client entry for ALL of the module's pages (owner 2026-12-21: moving between a
  // module's pages rebuilt the whole page — its header and tabs included — because every page was its own
  // entry). The root picks the page by `island.route` (the route pattern, set by the core's page host); a
  // layout two routes share is the same component, so it stays mounted and only the page inside it changes.
  const pageRoutes = routes.filter((r) => r.page)
  let pagesRoot = null
  const PAGES_ENTRY = 'pages'
  if (pageRoutes.length) {
    const lines = ['<script module>']
    const comp = new Map()
    const compName = (file, prefix) => {
      if (!comp.has(file)) {
        const name = `${prefix}${comp.size}`
        comp.set(file, name)
        lines.push(`  import ${name} from ${js(file)}`)
      }
      return comp.get(file)
    }
    const table = pageRoutes.map((route) => {
      const chain = route.layouts
        .map((l, li) => (l.svelte ? `{ C: ${compName(l.svelte, 'L')}, li: ${li} }` : null))
        .filter(Boolean)
      return `    ${js(route.pattern)}: { layouts: [${chain.join(', ')}], page: ${compName(route.page.svelte, 'P')} },`
    })
    const [open, close] = designWrap(release)
    if (open) lines.push(DESIGN_IMPORT)
    lines.push(
      '  const ROUTES = {',
      ...table,
      '  }',
      '</script>',
      '',
      '<script>',
      '  let { island } = $props()',
      '  const r = $derived(ROUTES[island.route])',
      ...(open ? designScript(release) : []),
      '</script>',
      '',
      '{#snippet chain(i)}',
      '  {#if i < r.layouts.length}',
      '    {@const L = r.layouts[i]}',
      '    <L.C data={island.layoutData[L.li]}>{@render chain(i + 1)}</L.C>',
      '  {:else}',
      // Through a {@const}: as a tag, `<r.page>` reads the derived's property without unwrapping it
      // (compiled to `r.page`, always undefined), so every page rendered empty inside its layouts.
      '    {@const P = r.page}',
      '    <P data={island.data} form={island.form} />',
      '  {/if}',
      '{/snippet}',
      '',
      '{#if !r}',
      // Fail loud: a payload without a known route is a core/bundle mismatch, never a blank page.
      '  {(() => { throw new Error(`module island: no page for route ${JSON.stringify(island.route)}`) })()}',
      '{:else}',
      `  ${open}{@render chain(0)}${close}`,
      '{/if}',
      '',
    )
    const rootFile = path.join(gen, 'root-pages.svelte')
    writeFileSync(rootFile, lines.join('\n'))
    const entryFile = path.join(gen, 'entry-pages.svelte.js')
    writeFileSync(entryFile, clientEntrySource(rootFile))
    clientEntries[PAGES_ENTRY] = entryFile
    pagesRoot = imp(rootFile, false)
  }
  routes.forEach((route) => {
    const layoutLoads = route.layouts.map((l) =>
      l.server ? `loadOf(${imp(l.server, true)}, ${js(l.server)})` : 'null',
    )
    const parts = [`pattern: ${js(route.pattern)}`, `layoutLoads: [${layoutLoads.join(', ')}]`]
    if (route.page) {
      const page = route.page.server ? imp(route.page.server, true) : null
      const pageParts = [
        page ? `load: loadOf(${page}, ${js(route.page.server)}) ?? undefined` : null,
        page ? `actions: actionsOf(${page}, ${js(route.page.server)})` : null,
        `render: renderPage(${pagesRoot}, ${js(route.pattern)})`,
        `client: ${js(`${PAGES_ENTRY}.js`)}`,
      ].filter(Boolean)
      parts.push(`page: { ${pageParts.join(', ')} }`)
    }
    if (route.endpoint)
      parts.push(`endpoint: endpointOf(${imp(route.endpoint, true)}, ${js(route.endpoint)})`)
    routeExprs.push(`  { ${parts.join(', ')} },`)
  })
  // §11: embeds/<name>/{+embed.svelte, +embed.server.ts}: an island root of its own.
  const embedExprs = []
  for (const e of embeds) {
    const rootFile = path.join(gen, `embed-root-${e.name}.svelte`)
    const [open, close] = designWrap(release)
    writeFileSync(
      rootFile,
      [
        '<script>',
        `  import Embed from ${js(e.svelte)}`,
        ...(open ? [DESIGN_IMPORT] : []),
        '  let { island } = $props()',
        ...(open ? designScript(release) : []),
        '</script>',
        '',
        `${open}<Embed data={island.data} form={island.form} />${close}`,
        '',
      ].join('\n'),
    )
    const name = `embed-${e.name}`
    if (clientEntries[name]) throw new Error(`two islands share the client entry name "${name}"`)
    const entryFile = path.join(gen, `embed-entry-${e.name}.svelte.js`)
    writeFileSync(entryFile, clientEntrySource(rootFile))
    clientEntries[name] = entryFile
    const mod = e.server ? imp(e.server, true) : null
    const root = imp(rootFile, false)
    const parts = [
      `name: ${js(e.name)}`,
      mod ? `load: loadOf(${mod}, ${js(e.server)}) ?? undefined` : null,
      mod ? `actions: actionsOf(${mod}, ${js(e.server)})` : null,
      `render: renderWith(${root})`,
      `client: ${js(`${name}.js`)}`,
    ].filter(Boolean)
    embedExprs.push(`  { ${parts.join(', ')} },`)
  }
  server.push(
    'const routes = [',
    ...routeExprs,
    ']',
    'const embeds = [',
    ...embedExprs,
    ']',
    'export default { ...official, routes, embeds }',
    '',
  )
  const serverEntry = path.join(gen, 'server-entry.js')
  writeFileSync(serverEntry, server.join('\n'))
  return { serverEntry, clientEntries }
}

const svelteOptions = () => ({
  configFile: false,
  emitCss: false,
  compilerOptions: {
    css: 'injected',
    runes: ({ filename }) => (filename.split(/[/\\]/).includes('node_modules') ? undefined : true),
  },
})

/** `$lib/x` → the core file, resolved by Vite (extensions, `.js` → `.ts`). */
function libResolver() {
  return {
    name: 'eigen-lib',
    enforce: 'pre',
    async resolveId(id, importer) {
      if (id !== '$lib' && !id.startsWith('$lib/')) return null
      return this.resolve(path.join(SRC_LIB, id.slice(5)), importer, { skipSelf: true })
    },
  }
}

/**
 * A module repo's vendored SDK (vendor/eigen-sdk/, scripts/sdk-vendor.mjs) carries copies of the core
 * sources its UI kit reaches under official/ui/core/, with every `$lib/x` rewritten to a relative path so
 * the repo typechecks and tests without a core. Its release builds from the core checkout of its
 * .sdk-commit, so the build undoes the rewrite: a kit file's import into core/src/lib/x is `$lib/x` again
 * (and core/<other> is the core's own file). The build then resolves the kit exactly as for a module in
 * this checkout: host reads stay host reads (island-public-env, whose `$env/dynamic/public` only the core
 * resolves), bundled core files are the core's, bridges and redirects apply. Returns null for an SDK
 * without vendored core files (the core's contracts/sdk/). Fails loud when a vendored copy the
 * bundle takes is not this core's file (re-vendor from the matching core commit).
 */
export function vendoredCoreResolver(sdk) {
  const coreDir = path.join(sdk, UI_CORE_DIR)
  const manifestFile = path.join(coreDir, 'manifest.json')
  if (!existsSync(manifestFile)) return null
  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'))
  if (!Array.isArray(manifest.files)) throw new Error(`${manifestFile} lists no files`)
  const shaOf = new Map(manifest.files.map((f) => [f.source, f.sha256]))
  // Vite hands plugins real paths (on macOS /var is /private/var).
  const roots = [coreDir, ...(existsSync(coreDir) ? [realpathSync(coreDir)] : [])]
  const libDir = path.join('src', 'lib')
  return {
    name: 'eigen-vendored-core',
    enforce: 'pre',
    async resolveId(id, importer) {
      if (!importer || !id.startsWith('.')) return null
      const full = path.resolve(path.dirname(importer.split('?')[0]), id)
      const root = roots.find((r) => full.startsWith(r + path.sep))
      if (!root) return null
      if (roots.some((r) => importer.startsWith(r + path.sep)))
        throw new Error(`${importer}: a vendored core file was loaded; the build reads the core's own (${id})`)
      const rel = path.relative(root, full)
      // Only what the bundle really takes from the copy has to match: the UI kit comes from the kernel.
      const source = [...shaOf.keys()].find((f) => f === rel || (f.startsWith(rel) && resolveFile(path.join(REPO, rel)) === path.join(REPO, f)))
      if (source && sha256Of(path.join(REPO, source)) !== shaOf.get(source))
        throw new Error(
          `${importer}: the vendored ${source} differs from this core checkout: build against the core at vendor/eigen-sdk/.sdk-commit, or re-vendor (scripts/sdk-vendor.mjs)`,
        )
      const target = rel.startsWith(libDir + path.sep)
        ? `$lib/${path.relative(libDir, rel).split(path.sep).join('/')}`
        : path.join(REPO, rel)
      const resolved = await this.resolve(target, importer, { skipSelf: true })
      if (!resolved) throw new Error(`${importer}: "${id}" is vendored from the core's ${rel}, which this core checkout cannot resolve`)
      return resolved
    },
  }
}

/**
 * `eigen-sdk[/sub]` → the SDK the module builds against (rules.mjs sdkRoot): the core's contracts/sdk/
 * for a module in this checkout, the module repo's vendor/eigen-sdk/ for a release from its own repo.
 */
function sdkResolver(root) {
  return {
    name: 'eigen-sdk',
    enforce: 'pre',
    resolveId(id) {
      return isSdkSpecifier(id) ? sdkFileOf(id, root) : null
    },
  }
}

/**
 * Server: host specifiers become reads of the host surface; deps and builtins stay external. Each
 * host specifier the bundle resolves is added to `used`: none at all means the bundle is on the SDK
 * only (module.json `usesHostSurface: false`) and loads on any core in its coreApi range.
 */
function serverImports(lock, used) {
  return {
    name: 'eigen-host-surface',
    enforce: 'pre',
    resolveId(id) {
      if (SERVER_SHIMS[id]) return path.join(SHIMS, SERVER_SHIMS[id])
      if (isHostSpecifier(id)) {
        if (!lock.specifiers[id]) {
          this.error(
            `"${id}" is not in contracts/host-surface.lock.json: run node scripts/module-build/surface.mjs`,
          )
        }
        used.add(id)
        return HOST_PREFIX + id
      }
      if (isServerExternal(id)) return { id, external: true }
      return null
    },
    load(id) {
      if (!id.startsWith(HOST_PREFIX)) return null
      const spec = id.slice(HOST_PREFIX.length)
      const names = lock.specifiers[spec]
      const lines = [
        `const surface = globalThis[Symbol.for('eigen.host-surface/1')]`,
        `if (!surface) throw new Error('official module: the host surface is not set (globalThis[Symbol.for("eigen.host-surface/1")])')`,
        `const ns = surface[${js(spec)}]`,
        `if (!ns) throw new Error(${js(`official module: the host surface has no "${spec}"`)})`,
        ...names.map((name, i) => `const e${i} = ns[${js(name)}]`),
        `export { ${names.map((name, i) => `e${i} as ${name === 'default' ? 'default' : js(name)}`).join(', ')} }`,
      ]
      return lines.join('\n')
    },
  }
}

/**
 * A relative import inside src/lib as its `$lib/…` specifier (a core component importing its
 * sibling keeper, `./call-presence.svelte`), so a bridged keeper is bridged however it is imported.
 */
function libSpecifier(id, importer) {
  // The bridges themselves reach the real keeper file relatively.
  if (!importer || !id.startsWith('.') || importer.startsWith(SHIMS + path.sep)) return null
  const full = path.resolve(path.dirname(importer.split('?')[0]), id)
  if (!full.startsWith(SRC_LIB + path.sep)) return null
  return `$lib/${path.relative(SRC_LIB, full).split(path.sep).join('/')}`.replace(/\.(ts|js)$/, '')
}

/** Client: `$app/*` and `$env/dynamic/public` → island shims; any other `$app/*` / `$env/*` fails. */
function clientImports(seen) {
  return {
    name: 'eigen-island-shims',
    enforce: 'pre',
    resolveId(id, importer) {
      if (CLIENT_SHIMS[id]) return path.join(SHIMS, CLIENT_SHIMS[id])
      const bridge = CLIENT_BRIDGES[id] ?? CLIENT_BRIDGES[libSpecifier(id, importer)]
      if (bridge) return path.join(SHIMS, bridge)
      const redirect = CLIENT_CORE_REDIRECTS[id] ?? CLIENT_CORE_REDIRECTS[libSpecifier(id, importer)]
      if (redirect) return path.join(SHIMS, redirect)
      if (id.startsWith('$app/') || id.startsWith('$env/')) {
        this.error(
          `"${id}" is not available in a module island (supported: ${Object.keys(CLIENT_SHIMS).join(', ')})`,
        )
      }
      return null
    },
    transform(_code, id) {
      const file = id.split('?')[0]
      if (!file.includes('/node_modules/') && /\.(svelte|ts|js)$/.test(file)) seen.add(file)
      return null
    },
  }
}

const baseConfig = (plugins) => ({
  configFile: false,
  envDir: false,
  root: REPO,
  logLevel: 'warn',
  clearScreen: false,
  plugins,
})

let coreCandidateSet = null
/**
 * The class candidates in the core's own sources (src/): the core's stylesheet (Tailwind scans the
 * whole repo) already carries their utilities. A module sheet loads beside it in the same
 * `utilities` layer, so re-emitting one (`.hidden`) after the core's variant (`md:block`) would
 * override the core's responsive rules on the core's own elements: the module sheet carries only
 * the utilities the core lacks.
 */
function coreCandidates() {
  coreCandidateSet ??= new Set(
    new Scanner({
      sources: [{ base: path.join(REPO, 'src'), pattern: '**/*', negated: false }],
    }).scan(),
  )
  return coreCandidateSet
}

/**
 * The module's sheet, in two layers (order: MODULE_CSS_LAYERS, contracts/official-module.ts):
 *  - `modules`, above the core's utilities: the utilities the core lacks, and the module's own design tokens;
 *  - `modules-base`, below them: the ones the core's sheet carries today. There they never override the core
 *    (its variants win), but the module keeps its look when a later core no longer uses the class itself.
 */
async function buildCss(files, moduleDir, release) {
  const sources = [...files].filter(
    (f) => f.startsWith(moduleDir) || f.startsWith(path.join(SRC_LIB, 'components')),
  )
  const core = coreCandidates()
  const candidates = new Scanner({}).scanFiles(
    sources.map((file) => ({
      content: readFileSync(file, 'utf8'),
      extension: path.extname(file).slice(1),
    })),
  )
  const sheet = async (layer, list) => {
    const input = `@reference ${js(CORE_CSS)};\n@layer ${layer} {\n  @tailwind utilities;\n}\n`
    const compiler = await twCompile(input, { base: path.dirname(CORE_CSS), onDependency: () => {} })
    return twOptimize(compiler.build(list), { minify: true }).code
  }
  return [
    MODULE_CSS_LAYERS,
    await sheet('modules-base', candidates.filter((c) => core.has(c))),
    await sheet('modules', candidates.filter((c) => !core.has(c))),
    designCss(release),
  ].join('')
}

/** The design tokens the core defines (custom properties of its stylesheets). */
export function coreDesignTokens() {
  const files = [CORE_CSS, ...['tiles.css', 'ai-edge.css'].map((f) => path.join(SRC_LIB, 'styles', f))]
  return new Set(files.flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/^\s*(--[a-z0-9-]+)\s*:/gm)].map((m) => m[1])))
}

/**
 * release.json `design`: the module's own values for the core's design tokens, on its own pages, embeds and
 * their popovers only. A token the core does not define fails the build (it would change nothing).
 */
function designCss({ id, design }) {
  if (!design) return ''
  const known = coreDesignTokens()
  const block = (prefix, tokens = {}) => {
    const entries = Object.entries(tokens)
    if (!entries.length) return ''
    const unknown = entries.map(([t]) => t).filter((t) => !known.has(t))
    if (unknown.length) throw new Error(`${id}: release.json design sets ${unknown.join(', ')}, which the core's design has not (src/routes/layout.css)`)
    // An inherited colour is already computed above the island: take the module's own.
    const own = tokens['--foreground'] ? 'color:var(--foreground);' : ''
    const at = [`[data-island="${id}"]`, `[data-island-portal="${id}"]`].map((s) => prefix + s).join(',')
    return `${at}{${entries.map(([t, v]) => `${t}:${v};`).join('')}${own}}`
  }
  return `@layer modules{${block('', design.tokens)}${block('.dark ', design.dark)}}`
}

/** Build one module into <distRoot>/<id>/<version>/. Returns { id, version, out }. */
/**
 * Copy each `public.static` file from `<dir>/client/<name>` into `<out>/client/<name>`; a listed file that
 * is missing (or not a file) throws.
 * @param {string} dir @param {string} out @param {string[]} names
 */
export function copyPublicStatic(dir, out, names) {
  for (const name of names) {
    const from = path.join(dir, 'client', name)
    if (!existsSync(from) || !statSync(from).isFile())
      throw new Error(`${dir}/release.json: public.static lists "${name}" but ${from} is not a file`)
    mkdirSync(path.join(out, 'client'), { recursive: true })
    const to = path.join(out, 'client', name)
    // Never overwrite a file Vite emitted under the same name: rename the static file instead.
    if (existsSync(to)) throw new Error(`${dir}/release.json: public.static "${name}" collides with a built client file of the same name`)
    copyFileSync(from, to)
  }
}

export async function buildModule(dir, { distRoot = path.join(REPO, 'modules-dist'), pin = false } = {}) {
  if (!existsSync(path.join(REPO, '.svelte-kit/tsconfig.json'))) {
    throw new Error(
      '.svelte-kit/tsconfig.json is missing (tsconfig.json extends it): run npx svelte-kit sync',
    )
  }
  const release = readRelease(dir)
  if (!SEMVER.test(release.version))
    throw new Error(`${dir}/release.json: version "${release.version}" is not semver`)
  const migrations = readMigrations(dir)
  const routes = scanRoutes(path.join(dir, 'routes'))
  const embeds = scanEmbeds(path.join(dir, 'embeds'))
  for (const r of routes) {
    for (const [kind, has] of [
      ['page', r.page],
      ['api', r.endpoint],
    ]) {
      if (has && !release.mounts.some((m) => m.kind === kind && underPrefix(r.pattern, m.prefix))) {
        throw new Error(
          `${r.dir}: ${r.pattern} (${kind}) lies under none of the module's ${kind} mounts`,
        )
      }
    }
  }
  const lock = readLock()
  const hostSurface = lockSha()
  const out = path.join(distRoot, release.id, release.version)
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
  const gen = path.join(
    REPO,
    'node_modules/.cache/module-build',
    `${release.id}-${release.version}-${process.pid}`,
  )
  rmSync(gen, { recursive: true, force: true })
  mkdirSync(gen, { recursive: true })
  try {
    const { serverEntry, clientEntries } = generate(dir, routes, embeds, gen, release)
    const sdk = sdkRoot(dir)
    const vendored = vendoredCoreResolver(sdk)
    const kit = await uiKitNames()
    const kitUsed = { client: {}, server: {} }
    const sdkPlugins = [sdkResolver(sdk), ...(vendored ? [vendored] : [])]
    const hostUsed = new Set()

    await viteBuild({
      ...baseConfig([uiKitImports('server', kit, kitUsed.server, libSpecifier), ...sdkPlugins, serverImports(lock, hostUsed), libResolver(), svelte(svelteOptions())]),
      ssr: { noExternal: true, target: 'node' },
      build: {
        ssr: serverEntry,
        outDir: out,
        emptyOutDir: false,
        minify: false,
        sourcemap: false,
        rolldownOptions: {
          output: { format: 'es', entryFileNames: 'server.mjs', codeSplitting: false },
        },
      },
    })

    const seen = new Set()
    const css = []
    if (Object.keys(clientEntries).length) {
      // One build per entry (a page's or an embed's), a factory that takes its own instance of the
      // kernel's UI kit (Svelte runtime, components, island shims), so two islands of one module on
      // screen together (the wish button in the top bar + the board on /contribute) share no shim state.
      let first = true
      for (const [name, entryFile] of Object.entries(clientEntries)) {
        await viteBuild({
          ...baseConfig([uiKitImports('client', kit, kitUsed.client, libSpecifier), ...sdkPlugins, clientImports(seen), libResolver(), svelte(svelteOptions())]),
          // The files land in client/, which is where /_modules serves them: asset URLs (a worker, a
          // font) are base + their path inside outDir.
          base: officialModuleAssetUrl(release.id, release.version, `${OFFICIAL_MODULE_CLIENT_DIR}/`),
          build: {
            outDir: path.join(out, 'client'),
            emptyOutDir: first,
            modulePreload: false,
            sourcemap: false,
            rolldownOptions: {
              input: { [name]: entryFile },
              preserveEntrySignatures: 'exports-only',
              output: {
                format: 'es',
                entryFileNames: '[name].js',
                codeSplitting: false,
                assetFileNames: 'assets/[name]-[hash][extname]',
              },
            },
          },
        })
        await asIslandFactory(path.join(out, 'client', `${name}.js`))
        first = false
      }
      const cssText = await buildCss(seen, dir, release)
      writeFileSync(path.join(out, 'client', `${release.id}.css`), cssText)
      css.push(`${release.id}.css`)
    }

    if (migrations.length)
      cpSync(path.join(dir, 'migrations'), path.join(out, 'migrations'), { recursive: true })

    // After Vite (which owns client/): the public surface's static files, kept in the repo at client/<name>.
    // They ride in the bundle dir, so the release tarball's signed SHA256SUMS covers them like everything else.
    if (release.public) copyPublicStatic(dir, out, release.public.static)

    const moduleJson = officialModuleJson.parse({
      format: OFFICIAL_MODULE_FORMAT,
      id: release.id,
      version: release.version,
      coreApi: withUiKitCoreApi(release.coreApi),
      uiKit: { svelte: SVELTE_VERSION, client: usedLists(kitUsed.client), server: usedLists(kitUsed.server) },
      // A bundle that reads the host surface is tied to its exact hash; one on the SDK only is not.
      ...(hostUsed.size ? { usesHostSurface: true, hostSurface } : { usesHostSurface: false }),
      commit: gitHead(),
      mounts: release.mounts,
      css,
      migrations,
      ...(embeds.length ? { embeds: embeds.map((e) => e.name) } : {}),
      ...(release.ports?.length ? { ports: release.ports } : {}),
      ...(release.public ? { public: release.public } : {}),
    })
    writeFileSync(path.join(out, 'module.json'), `${JSON.stringify(moduleJson, null, 2)}\n`)
  } finally {
    rmSync(gen, { recursive: true, force: true })
  }
  updateDistribution(distRoot, release.id, release.version, { pin })
  return { id: release.id, version: release.version, out }
}

/** A bundle takes its UI kit from the kernel, which cores before UI_KIT_CORE_API do not serve: its range starts there. */
function withUiKitCoreApi(range) {
  const from = range.slice(1)
  return from.split('.')[0] === UI_KIT_CORE_API.split('.')[0] && newer(UI_KIT_CORE_API, from) ? `^${UI_KIT_CORE_API}` : range
}

/** The kit's own Vite config for one side (the core's sources, this checkout). */
function uiKitConfig(side) {
  const imports =
    side === 'client' ? clientImports(new Set()) : serverImports(readLock(), new Set())
  return baseConfig([sdkResolver(path.join(REPO, 'contracts/sdk')), imports, libResolver(), svelte(svelteOptions())])
}

let kitNames = null
/** Every export of every kit specifier on both sides: { client: {spec: [names]}, server: {…} }. */
export function uiKitNames() {
  kitNames ??= (async () => {
    checkLiveBindings()
    const names = {}
    for (const side of ['client', 'server']) {
      const specs = Object.entries(UI_KIT_SPECIFIERS[side])
      const input = Object.fromEntries(specs.map(([, target], i) => [`s${i}`, target]))
      const { output } = await viteBuild({
        ...uiKitConfig(side),
        ...(side === 'server' ? { ssr: { noExternal: true, target: 'node' } } : {}),
        build: {
          write: false,
          minify: false,
          ...(side === 'server' ? { ssr: true } : {}),
          modulePreload: false,
          rolldownOptions: { input, preserveEntrySignatures: 'strict', output: { format: 'es', entryFileNames: '[name].js' } },
        },
      })
      names[side] = {}
      specs.forEach(([spec], i) => {
        const chunk = output.find((o) => o.type === 'chunk' && o.isEntry && o.name === `s${i}`)
        if (!chunk) throw new Error(`UI kit: no ${side} entry for "${spec}"`)
        names[side][spec] = [...chunk.exports].sort()
      })
    }
    return names
  })()
  return kitNames
}

/** Builds the kernel's UI kit into <distRoot>/_ui-kit/ (scripts/module-build/ui-kit.mjs says what it is). */
export async function buildUiKit({ distRoot = path.join(REPO, 'modules-dist') } = {}) {
  const out = path.join(distRoot, UI_KIT_DIR)
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
  const names = await uiKitNames()
  const gen = path.join(REPO, 'node_modules/.cache/module-build', `ui-kit-${process.pid}`)
  mkdirSync(gen, { recursive: true })
  try {
    for (const side of ['client', 'server']) {
      const entry = path.join(gen, `${side}.js`)
      writeFileSync(entry, uiKitEntrySource(side))
      const file = side === 'client' ? 'client.js' : 'server.mjs'
      await viteBuild({
        ...uiKitConfig(side),
        ...(side === 'server' ? { ssr: { noExternal: true, target: 'node' } } : {}),
        build: {
          outDir: out,
          emptyOutDir: false,
          modulePreload: false,
          sourcemap: false,
          ...(side === 'server' ? { ssr: entry, minify: false } : {}),
          rolldownOptions: {
            ...(side === 'client' ? { input: { client: entry }, preserveEntrySignatures: 'exports-only' } : {}),
            output: { format: 'es', entryFileNames: file, codeSplitting: false },
          },
        },
      })
    }
  } finally {
    rmSync(gen, { recursive: true, force: true })
  }
  const client = path.join(out, 'client.js')
  await asUiKitFactory(client)
  writeFileSync(
    path.join(out, 'kit.json'),
    `${JSON.stringify({ format: UI_KIT_FORMAT, svelte: SVELTE_VERSION, clientSha256: sha256Of(client), ...names })}\n`,
  )
  return out
}

const semverParts = (v) => v.split('.').map(Number)
const newer = (a, b) => {
  const [x, y] = [semverParts(a), semverParts(b)]
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]
  return false
}

/**
 * DISTRIBUTION.json names the version per id the core ships. A single build names the newest one
 * built; a pinned build (--all: the distribution is the source tree) names exactly the source
 * version, so a leftover newer build in the dist root never decides what the core ships.
 */
export function updateDistribution(distRoot, id, version, { pin = false } = {}) {
  const file = path.join(distRoot, 'DISTRIBUTION.json')
  const dist = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { modules: {} }
  const current = dist.modules[id]
  if (pin || !current || newer(version, current)) dist.modules[id] = version
  dist.modules = Object.fromEntries(
    Object.entries(dist.modules).sort(([a], [b]) => a.localeCompare(b)),
  )
  writeFileSync(file, `${JSON.stringify(dist, null, 2)}\n`)
}

async function main() {
  const args = process.argv.slice(2)
  const outAt = args.indexOf('--out')
  const distRoot = outAt >= 0 ? path.resolve(args[outAt + 1] ?? '') : undefined
  if (outAt >= 0 && !args[outAt + 1]) throw new Error('--out needs a directory')
  const named = outAt >= 0 ? args.filter((_, i) => i !== outAt && i !== outAt + 1) : args
  const rest = named.filter((a) => a !== '--ui-kit')
  if (named.length !== rest.length || rest.includes('--all'))
    console.log(`built the UI kit → ${path.relative(process.cwd(), await buildUiKit({ distRoot }))}`)
  if (!rest.length && named.length) return
  // A module pinned in modules.lock.json ships from its own repo's signed release
  // (scripts/modules-lock.mjs fetch/distribute); --all builds every other one from source.
  if (rest.includes('--all')) {
    const both = lockedWithSource(readModulesLock())
    if (both.length) {
      throw new Error(
        `modules.lock.json pins ${both.join(', ')}, which still have modules/<id>/release.json: remove the source dir or the lock entry`,
      )
    }
  }
  const dirs = rest.includes('--all')
    ? moduleDirs({ withFixtures: false })
    : rest.map(resolveModuleDir)
  if (!dirs.length && !rest.includes('--all')) {
    throw new Error('usage: build.mjs <dir-or-id>... | --all [--out <dist root>]')
  }
  if (!dirs.length) console.log('no official modules under modules/ (none has a release.json)')
  for (const dir of dirs) {
    const { id, version, out } = await buildModule(dir, { distRoot, pin: rest.includes('--all') })
    console.log(`built ${id}@${version} → ${path.relative(process.cwd(), out)}`)
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e)
    process.exit(1)
  })
}
