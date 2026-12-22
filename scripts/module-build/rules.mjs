import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
// Shared rules of the official-module build (plan/phase-module-releases.md §9; README.md here).
// Which imports become host-surface reads, which stay external, how core files are found.
import { builtinModules } from 'node:module'
import path from 'node:path'
import { init, parse } from 'es-module-lexer'
import { transform } from 'esbuild'
import { ISLAND_CLIENT_SERVICES } from '../../contracts/official-module.ts'
import { officialModuleDirs } from './official-modules.mjs'

export const REPO = path.resolve(import.meta.dirname, '../..')
export const SRC_LIB = path.join(REPO, 'src/lib')
export const LOCK_PATH = path.join(REPO, 'contracts/host-surface.lock.json')
export const SURFACE_TS_PATH = path.join(REPO, 'src/lib/module-host/surface.generated.ts')
export const FIXTURE_DIRS = [path.join(REPO, 'contracts/fixtures/official-modules/hello')]
export const HOST_SURFACE_FORMAT = 'eigen.host-surface/1'

const ROOT_PKG = JSON.parse(readFileSync(path.join(REPO, 'package.json'), 'utf8'))
const RUNTIME_DEPS = Object.keys(ROOT_PKG.dependencies ?? {})
const BUILTINS = new Set(builtinModules)

/** The SDK's one import specifier (`eigen-sdk/official`, …; svelte.config.js kit.alias in the core). */
export const SDK_SPECIFIER = 'eigen-sdk'
export const isSdkSpecifier = (spec) => spec === SDK_SPECIFIER || spec.startsWith(`${SDK_SPECIFIER}/`)

/**
 * Where `eigen-sdk` resolves for the module at `dir`: a module inside this core checkout (modules/<id>,
 * the contract fixtures) uses the core's contracts/sdk/; a module repo (a dir outside it:
 * scripts/module-release.sh builds it from the core checkout of its .sdk-commit) uses its vendored
 * vendor/eigen-sdk/, which must be there.
 */
export function sdkRoot(dir) {
  const abs = path.resolve(dir)
  if (abs.startsWith(REPO + path.sep)) return path.join(REPO, 'contracts/sdk')
  const vendored = path.join(abs, 'vendor/eigen-sdk')
  if (!existsSync(path.join(vendored, '.sdk-version')))
    throw new Error(`${abs} is outside the core checkout and has no vendored SDK (vendor/eigen-sdk/.sdk-version): run scripts/sdk-vendor.mjs`)
  return vendored
}

/** `eigen-sdk[/sub]` → the file it names under `root` (sdkRoot); throws when there is none. */
export function sdkFileOf(spec, root) {
  const file = resolveFile(path.join(root, spec.slice(SDK_SPECIFIER.length)))
  if (!file) throw new Error(`"${spec}" names no file under ${root}`)
  return file
}

/** The island shim names, the SDK's one list (contracts/sdk/island-shims.json; check-imports.mjs reads it too). */
export const ISLAND_SHIM_NAMES = readIslandShims(path.join(REPO, 'contracts/sdk/island-shims.json'))

/** Reads an island-shims.json (core or vendored SDK); throws when it is missing or malformed. */
export function readIslandShims(file) {
  if (!existsSync(file)) throw new Error(`${file} does not exist (the SDK's island shim list)`)
  const { shims } = JSON.parse(readFileSync(file, 'utf8'))
  if (!Array.isArray(shims) || !shims.length || shims.some((s) => typeof s !== 'string' || !/^\$(app|env)\//.test(s)))
    throw new Error(`${file}: "shims" must be a non-empty list of $app/* / $env/* specifiers`)
  return shims
}

/** `$app/*` the client build maps to src/lib/module-kit/shims (the island has no SvelteKit router). */
const CLIENT_SHIM_FILES = {
  '$app/navigation': 'navigation.ts',
  '$app/forms': 'forms.ts',
  '$app/state': 'state.ts',
  '$app/stores': 'stores.ts',
  '$app/paths': 'paths.ts',
  '$app/environment': 'environment.ts',
  '$env/dynamic/public': 'env-public.ts',
}
{
  const listed = [...ISLAND_SHIM_NAMES].sort().join(', ')
  const mapped = Object.keys(CLIENT_SHIM_FILES).sort().join(', ')
  if (listed !== mapped)
    throw new Error(`module-build: contracts/sdk/island-shims.json lists [${listed}] but the build has shim files for [${mapped}]`)
}
export const CLIENT_SHIMS = Object.fromEntries(ISLAND_SHIM_NAMES.map((spec) => [spec, CLIENT_SHIM_FILES[spec]]))

/**
 * §13: core client state an island reaches as a client service. In the CLIENT build each specifier
 * resolves to its module-kit bridge (same getters, kept in sync with the core's keeper); in the
 * SERVER build to a stand-in that renders what the core's own server render shows (an empty,
 * never-connected keeper). The specifier list is the contract's `ISLAND_CLIENT_SERVICES`, locked in
 * contracts/host-surface.lock.json (`clientBridges`).
 */
const BRIDGE_FILES = {
  '$lib/calls/live-calls.svelte': 'live-calls.ts',
  '$lib/calls/call-presence.svelte': 'call-presence.ts',
  '$lib/messages/self-presence.svelte': 'self-presence.ts',
  '$lib/presence/company-presence.svelte': 'company-presence.ts',
  '$lib/presence/focus.svelte': 'focus.ts',
  '$lib/app-update/state.svelte': 'app-update.ts',
}
for (const spec of Object.keys(ISLAND_CLIENT_SERVICES)) {
  if (!BRIDGE_FILES[spec])
    throw new Error(`module-build: no bridge file for client service specifier "${spec}"`)
}
export const CLIENT_BRIDGES = Object.fromEntries(
  Object.entries(BRIDGE_FILES).map(([spec, file]) => [spec, `bridges/${file}`]),
)
/**
 * Core client modules an island's client build must never bundle a second copy of: the registry of
 * client services lives in the core's bundle, so a bundled copy is an empty registry (a core
 * component inside an island, such as module-embed-island.svelte, then found no service). Each
 * resolves to a shim that reaches the core's registry through the page host.
 */
export const CLIENT_CORE_REDIRECTS = {
  '$lib/module-host/client-services': 'client-services.ts',
}
export const SERVER_BRIDGES = Object.fromEntries(
  Object.entries(BRIDGE_FILES).map(([spec, file]) => [spec, `server/bridges/${file}`]),
)
export { ISLAND_CLIENT_SERVICES }

/**
 * `$app/*` the SERVER build maps to src/lib/module-kit/shims/server: the core's own copies only work
 * inside the core's SvelteKit render, so an island's server render reads its own props instead
 * (state/stores: page from the props render() got, page.data = {...coreData, ...data};
 * navigation/forms: inert).
 */
export const SERVER_SHIMS = {
  '$app/state': 'server/state.ts',
  '$app/stores': 'server/stores.ts',
  '$app/navigation': 'server/navigation.ts',
  '$app/forms': 'server/forms.ts',
  ...SERVER_BRIDGES,
}

/**
 * Server rule: is this import specifier read from the host surface?
 * `$lib/...` except `.svelte` files, `$lib/components/**` and `$lib/module-kit/**` (bundled);
 * `@sveltejs/kit` (and subpaths), `$app/*`, `$env/*`.
 */
export function isHostSpecifier(spec) {
  if (spec === '@sveltejs/kit' || spec.startsWith('@sveltejs/kit/')) return true
  if (Object.hasOwn(SERVER_SHIMS, spec)) return false
  if (spec.startsWith('$app/') || spec.startsWith('$env/')) return true
  if (spec === '$lib' || spec.startsWith('$lib/')) {
    if (spec.endsWith('.svelte')) return false
    if (spec === '$lib/components' || spec.startsWith('$lib/components/')) return false
    if (spec === '$lib/module-kit' || spec.startsWith('$lib/module-kit/')) return false
    // A core file that hands out Svelte components (module-icon's lucide icons) would give the
    // module components compiled for the CORE's Svelte runtime, which the module's own runtime
    // cannot render (lifecycle_outside_component). It is bundled and compiled with the module's.
    const file = resolveFile(path.join(SRC_LIB, spec.slice(5)))
    if (file && carriesSvelteComponents(file)) return false
    return true
  }
  return false
}

const IMPORT_SPECS = /(?:\bfrom\s*|\bimport\s*\(?\s*)['"]([^'"]+)['"]/g
const carries = new Map()

/**
 * Does this core file itself import Svelte components (a `.svelte` file or a Svelte component
 * package)? Direct imports only: following its `$lib` imports would bundle server singletons
 * (auth, boot) that reach a component somewhere far down, and those must stay the core's one copy.
 */
export function carriesSvelteComponents(file) {
  if (carries.has(file)) return carries.get(file)
  carries.set(file, false)
  let result = false
  // Type-only imports carry nothing at runtime; `svelte` itself is the runtime, not a component.
  const code = readFileSync(file, 'utf8').replace(
    /^\s*(?:import|export)\s+type\b[^;]*?from\s*['"][^'"]+['"]/gm,
    '',
  )
  for (const [, spec] of code.matchAll(IMPORT_SPECS)) {
    if (packageOf(spec) === 'svelte') continue
    if (spec.endsWith('.svelte')) result = true
    else if (spec.startsWith('.') || spec.startsWith('$')) continue
    else if (!spec.startsWith('node:') && isSveltePackage(spec)) result = true
    if (result) break
  }
  carries.set(file, result)
  return result
}

const sveltePkgs = new Map()

/** An `exports` map with a `svelte` condition anywhere in it. */
const hasSvelteCondition = (exp) =>
  !!exp &&
  typeof exp === 'object' &&
  Object.entries(exp).some(([key, value]) => key === 'svelte' || hasSvelteCondition(value))

/** The package name of a bare specifier (`@scope/name/sub` → `@scope/name`). */
const packageOf = (spec) =>
  spec
    .split('/')
    .slice(0, spec.startsWith('@') ? 2 : 1)
    .join('/')

/**
 * A package that ships Svelte components: `svelte` itself, or one with a `svelte` field or a
 * `svelte` export condition (@lucide/svelte, bits-ui). Depending on svelte is not enough:
 * @sveltejs/kit and better-auth do, and ship no components.
 */
export function isSveltePackage(spec) {
  const name = packageOf(spec)
  if (sveltePkgs.has(name)) return sveltePkgs.get(name)
  let result = name === 'svelte'
  const pkgPath = path.join(REPO, 'node_modules', name, 'package.json')
  if (!result && existsSync(pkgPath)) {
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
    result = 'svelte' in pkg || hasSvelteCondition(pkg.exports)
  }
  sveltePkgs.set(name, result)
  return result
}

/** Server rule: node builtins and the root package.json `dependencies` resolve from the core at runtime. */
export function isServerExternal(spec) {
  if (spec.startsWith('node:') || BUILTINS.has(spec)) return true
  // Svelte component packages are compiled with the module's own Svelte, never the core's.
  if (isSveltePackage(spec)) return false
  return RUNTIME_DEPS.some((dep) => spec === dep || spec.startsWith(`${dep}/`))
}

const EXTS = ['', '.ts', '.js', '.svelte.ts', '.svelte.js', '/index.ts', '/index.js']

/** Resolve a path without extension the way Vite/TS would (`.js` written for a `.ts` file included). */
export function resolveFile(base) {
  const candidates = []
  for (const ext of EXTS) candidates.push(base + ext)
  if (base.endsWith('.js')) candidates.push(base.slice(0, -3) + '.ts')
  for (const c of candidates) if (existsSync(c) && statSync(c).isFile()) return c
  return null
}

/** The core file (or kit runtime file) behind a host specifier. Throws when there is none. */
export function coreFileOf(spec) {
  let file = null
  if (spec === '$lib' || spec.startsWith('$lib/'))
    file = resolveFile(path.join(SRC_LIB, spec.slice(5)))
  else if (spec === '@sveltejs/kit')
    file = path.join(REPO, 'node_modules/@sveltejs/kit/src/exports/index.js')
  else if (spec.startsWith('$app/')) {
    const name = spec.slice(5)
    file = resolveFile(path.join(REPO, 'node_modules/@sveltejs/kit/src/runtime/app', name))
  }
  if (!file) throw new Error(`host surface: cannot resolve "${spec}" to a core file`)
  return file
}

let lexerReady = null
async function lexer() {
  lexerReady ??= init
  await lexerReady
}

/** Value imports of a TS/JS source (type-only imports are dropped). For .svelte, every <script> block. */
export async function importsOf(file) {
  await lexer()
  const source = readFileSync(file, 'utf8')
  const chunks = []
  if (file.endsWith('.svelte')) {
    // Structure only: pull out the <script> blocks; their imports may be used by the template alone,
    // so keep every value import (verbatimModuleSyntax) and only drop `import type`.
    for (const m of source.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) {
      const out = await transform(m[1], {
        loader: 'ts',
        tsconfigRaw: { compilerOptions: { verbatimModuleSyntax: true } },
      })
      chunks.push(out.code)
    }
  } else {
    const loader = file.endsWith('.ts') ? 'ts' : 'js'
    chunks.push((await transform(source, { loader, format: 'esm' })).code)
  }
  const specs = []
  for (const code of chunks) {
    const [imports] = parse(code)
    for (const imp of imports) if (imp.n && imp.d === -1) specs.push(imp.n)
    for (const imp of imports) if (imp.d > -1 && imp.n) specs.push(imp.n)
  }
  return specs
}

/** Runtime export names of a core file, following `export * from` (relative or $lib). */
export async function exportNamesOf(spec, seen = new Set()) {
  if (spec === '$env/dynamic/private' || spec === '$env/dynamic/public') return ['env']
  if (spec.startsWith('$env/')) {
    throw new Error(
      `host surface: "${spec}" is not supported (static env is inlined per build; use $env/dynamic/*)`,
    )
  }
  if (spec.startsWith('@sveltejs/kit/'))
    throw new Error(`host surface: "${spec}" is not supported; import from @sveltejs/kit`)
  return exportsOfFile(coreFileOf(spec), seen)
}

async function exportsOfFile(file, seen) {
  if (seen.has(file)) return []
  seen.add(file)
  await lexer()
  const loader = file.endsWith('.ts') ? 'ts' : 'js'
  const { code } = await transform(readFileSync(file, 'utf8'), { loader, format: 'esm' })
  const [imports, exports] = parse(code)
  const names = new Set(exports.map((e) => e.n))
  for (const imp of imports) {
    if (!imp.n || imp.d !== -1) continue
    const stmt = code.slice(imp.ss, imp.se)
    if (!/^export\s*\*\s*from/.test(stmt)) continue
    let target = null
    if (imp.n.startsWith('.')) target = resolveFile(path.resolve(path.dirname(file), imp.n))
    else if (imp.n.startsWith('$lib/')) target = coreFileOf(imp.n)
    else if (imp.n.startsWith('#')) target = packageImportOf(file, imp.n)
    // A core file re-exporting the SDK (calls' $lib/calls/devices.ts …): the core's own contracts/sdk/.
    else if (isSdkSpecifier(imp.n)) target = sdkFileOf(imp.n, path.join(REPO, 'contracts/sdk'))
    if (!target)
      throw new Error(`host surface: cannot follow "export * from '${imp.n}'" in ${file}`)
    for (const n of await exportsOfFile(target, seen)) if (n !== 'default') names.add(n)
  }
  return [...names].sort()
}

/**
 * A package-internal `#name` import (package.json "imports"), resolved for the server: the
 * `default` condition (kit's `$app/paths` re-exports `#app/paths`, which is server.js there).
 */
function packageImportOf(file, spec) {
  let dir = path.dirname(file)
  while (dir !== path.dirname(dir)) {
    const pkgPath = path.join(dir, 'package.json')
    if (existsSync(pkgPath)) {
      const entry = JSON.parse(readFileSync(pkgPath, 'utf8')).imports?.[spec]
      const target = typeof entry === 'string' ? entry : (entry?.node ?? entry?.default)
      return typeof target === 'string' ? resolveFile(path.join(dir, target)) : null
    }
    dir = path.dirname(dir)
  }
  return null
}

/**
 * Every module source dir: modules/<id>/ with a release.json (validated, from official-modules.mjs,
 * the one source of the list), plus the fixtures.
 */
export function moduleDirs({ withFixtures = true } = {}) {
  const dirs = officialModuleDirs()
  if (withFixtures) dirs.push(...FIXTURE_DIRS)
  return dirs
}

/** A module's tests live next to its routes and never ship: what they import says nothing about the host surface. */
const SPEC_FILE = /\.(spec|test|e2e)\.(ts|js)$/

/** Host specifiers a module's server side imports (official.ts + routes/ + embeds/ + what they import, transitively). */
export async function hostSpecifiersOf(dir) {
  const sdk = sdkRoot(dir)
  const entries = [path.join(dir, 'official.ts')]
  for (const tree of ['routes', 'embeds']) {
    const root = path.join(dir, tree)
    if (existsSync(root)) entries.push(...walk(root).filter((f) => /\.(ts|js|svelte)$/.test(f) && !SPEC_FILE.test(f)))
  }
  return hostSpecifiersFrom(entries, sdk)
}

/** Host specifiers the server side of `entries` (files) imports, transitively; `sdk` = where `eigen-sdk` resolves. */
export async function hostSpecifiersFrom(entries, sdk) {
  const found = new Set()
  const seen = new Set()
  const queue = [...entries]
  while (queue.length) {
    const file = queue.shift()
    if (seen.has(file)) continue
    seen.add(file)
    for (const spec of await importsOf(file)) {
      if (isHostSpecifier(spec)) {
        found.add(spec)
        continue
      }
      let next = null
      if (spec.startsWith('.')) next = resolveFile(path.resolve(path.dirname(file), spec))
      else if (spec.startsWith('$lib/')) next = resolveFile(path.join(SRC_LIB, spec.slice(5)))
      else if (isSdkSpecifier(spec)) next = sdkFileOf(spec, sdk)
      if (next && !next.includes('/node_modules/')) queue.push(next)
    }
  }
  return [...found].sort()
}

export function walk(dir) {
  const out = []
  for (const name of readdirSync(dir).sort()) {
    const p = path.join(dir, name)
    if (statSync(p).isDirectory()) out.push(...walk(p))
    else out.push(p)
  }
  return out
}
