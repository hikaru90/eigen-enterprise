// The kernel's UI kit (docs/design-system.md › The kit comes from the kernel): the design of every module page is
// the core's. The core build compiles Svelte, bits-ui, the SDK's UI entry (contracts/sdk/official/ui) and
// the island shims ONCE into <dist root>/_ui-kit/, and a module bundle carries none of them: each such
// import is a read of the kit the running kernel hands it. A change to a kit component therefore reaches
// every module with the core release alone; no module is rebuilt.
//
//   _ui-kit/kit.json     UiKitDescription (contracts/official-module.ts): the Svelte version, every export by specifier
//   _ui-kit/client.js    export function createUiKit(): { uiKit: { [specifier]: namespace } }
//   _ui-kit/server.mjs   export const uiKit: { [specifier]: namespace }
//
// In the browser the kit is a FACTORY: every island entry gets its own instance (its own Svelte runtime
// and island shims), so two islands on one page share no state, exactly as when each bundled its own copy.
// On the server one instance serves all modules (a Svelte server render is synchronous).
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { init, parse } from 'es-module-lexer'
import { UI_KIT_GLOBAL } from '../../contracts/official-module.ts'
import { CLIENT_BRIDGES, CLIENT_CORE_REDIRECTS, CLIENT_SHIMS, REPO, SERVER_SHIMS, SRC_LIB } from './rules.mjs'

const js = JSON.stringify
const SHIMS = path.join(SRC_LIB, 'module-kit/shims')
const SDK_UI = path.join(REPO, 'contracts/sdk/official/ui')
const KIT_PREFIX = '\0eigen-ui-kit:'
// No dot in the virtual id: the Svelte compiler takes any `….svelte` or `….svelte.js` (`$lib/presence/focus.svelte`).
const kitId = (spec) => KIT_PREFIX + spec.replaceAll('.', '~')
const specOf = (id) => id.slice(KIT_PREFIX.length).replaceAll('~', '.')
/** The free name a client entry's factory takes its kit instance by. */
const KIT_ARG = '__eigenUiKit'

/** The Svelte version of this checkout: what the kit runs and what module components are compiled with. */
export const SVELTE_VERSION = JSON.parse(
  readFileSync(path.join(REPO, 'node_modules/svelte/package.json'), 'utf8'),
).version

/** Svelte's runtime entries, on both sides. */
const SVELTE = [
  'svelte',
  'svelte/animate',
  'svelte/attachments',
  'svelte/easing',
  'svelte/events',
  'svelte/internal/disclose-version',
  'svelte/internal/flags/legacy',
  'svelte/legacy',
  'svelte/motion',
  'svelte/reactivity',
  'svelte/reactivity/window',
  'svelte/store',
  'svelte/transition',
]
const SHARED = {
  ...Object.fromEntries(SVELTE.map((s) => [s, s])),
  'bits-ui': 'bits-ui',
  'eigen-sdk/official/ui': path.join(SDK_UI, 'index.ts'),
  'eigen-sdk/official/ui/locale': path.join(SDK_UI, 'locale.ts'),
}
const shimEntries = (map) => Object.entries(map).map(([spec, file]) => [spec, path.join(SHIMS, file)])

/** Specifier → what the kit build imports for it. The island state itself (`island`) is the generated entry's. */
export const UI_KIT_SPECIFIERS = {
  client: {
    ...SHARED,
    'svelte/internal/client': 'svelte/internal/client',
    'eigen-ui-kit/island': path.join(SHIMS, 'island.svelte.ts'),
    ...Object.fromEntries(shimEntries({ ...CLIENT_SHIMS, ...CLIENT_BRIDGES, ...CLIENT_CORE_REDIRECTS })),
  },
  server: {
    ...SHARED,
    'svelte/internal/server': 'svelte/internal/server',
    'svelte/server': 'svelte/server',
    'eigen-ui-kit/render-props': path.join(SHIMS, 'server/render-props.ts'),
    ...Object.fromEntries(shimEntries(SERVER_SHIMS)),
  },
}

/**
 * Exports Svelte assigns after import, so a bundle cannot read them once at load: the expression to use
 * instead, or null for one no compiled component uses (the module build then fails on it).
 * `window` / `document` are filled by the first mount, with the page's own.
 */
const LIVE_BINDINGS = {
  'svelte/internal/client': { window: 'globalThis.window', document: 'globalThis.document', active_effect: null },
}

/** Throws when Svelte's client entry exports a reassigned binding LIVE_BINDINGS does not know (a new Svelte). */
export function checkLiveBindings() {
  const root = path.join(REPO, 'node_modules/svelte/src/internal/client')
  const index = path.join(root, 'index.js')
  const known = LIVE_BINDINGS['svelte/internal/client']
  const code = readFileSync(index, 'utf8')
  for (const [, list, from] of code.matchAll(/export\s*\{([^}]*)\}\s*from\s*'([^']+)'/g)) {
    // Constants of the shared helpers (`var is_array = Array.isArray`) are declared so for speed only.
    if (from.includes('shared/utils')) continue
    const source = readFileSync(path.resolve(root, from), 'utf8')
    for (const item of list.split(',').map((s) => s.trim()).filter(Boolean)) {
      const [name, as = name] = item.split(/\s+as\s+/)
      const live = new RegExp(`^export (?:let|var) ${name.replaceAll('$', '\\$')}\\b`, 'm').test(source)
      if (live && !Object.hasOwn(known, as))
        throw new Error(`UI kit: Svelte ${SVELTE_VERSION} reassigns "${as}" (${from}) after import; add it to LIVE_BINDINGS (scripts/module-build/ui-kit.mjs)`)
    }
  }
}

/**
 * Module builds: every kit specifier becomes a read of the kernel's kit. `names` = kit.json's lists;
 * what the bundle reads is added to `used` ({ spec: Set }); `libSpecifier` names a relative import inside src/lib by its `$lib/…` specifier.
 */
export function uiKitImports(side, names, used, libSpecifier) {
  const specs = names[side]
  return {
    name: 'eigen-ui-kit',
    enforce: 'pre',
    resolveId(id, importer) {
      const spec = Object.hasOwn(specs, id) ? id : libSpecifier(id, importer)
      if (spec && Object.hasOwn(specs, spec)) return { id: kitId(spec), moduleSideEffects: false }
      if (id === 'svelte' || id.startsWith('svelte/'))
        this.error(`"${id}" (imported by ${importer}) is not in the kernel's UI kit: add it to scripts/module-build/ui-kit.mjs`)
      return null
    },
    load(id) {
      if (!id.startsWith(KIT_PREFIX)) return null
      const spec = specOf(id)
      const live = LIVE_BINDINGS[spec] ?? {}
      const list = specs[spec].filter((n) => live[n] !== null)
      const kit = side === 'client' ? KIT_ARG : `globalThis[Symbol.for(${js(Symbol.keyFor(UI_KIT_GLOBAL))})]`
      return [
        `function read(name) {`,
        `  const kit = ${kit}`,
        `  if (!kit) throw new Error('official module: the kernel handed over no UI kit')`,
        `  const ns = kit[${js(spec)}]`,
        `  if (!ns || !(name in ns)) throw new Error(${js(`official module: the kernel's UI kit has no ${spec} › `)} + name)`,
        `  return ns[name]`,
        `}`,
        ...list.map((name, i) => `const e${i} = ${live[name] ?? `/*#__PURE__*/ read(${js(name)})`}`),
        list.length
          ? `export { ${list.map((name, i) => `e${i} as ${name === 'default' ? 'default' : js(name)}`).join(', ')} }`
          : 'export {}',
      ].join('\n')
    },
    /** What the finished bundle really reads: module.json's `uiKit`, which the loader checks. */
    generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue
        for (const [id, info] of Object.entries(chunk.modules)) {
          if (!id.startsWith(KIT_PREFIX) || !info.renderedExports.length) continue
          const set = (used[specOf(id)] ??= new Set())
          for (const name of info.renderedExports) set.add(name)
        }
      }
    },
  }
}

/** `used` as sorted lists, for module.json. */
export const usedLists = (used) =>
  Object.fromEntries(
    Object.entries(used)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([spec, names]) => [spec, [...names].sort()]),
  )

/** The kit bundle's own entry: every specifier's namespace, by specifier. */
export function uiKitEntrySource(side) {
  const specs = Object.entries(UI_KIT_SPECIFIERS[side])
  return [
    ...specs.map(([, target], i) => `import * as s${i} from ${js(target)}`),
    'export const uiKit = {',
    ...specs.map(([spec], i) => `  ${js(spec)}: s${i},`),
    '}',
    '',
  ].join('\n')
}

/**
 * Turns a self-contained ES bundle into a factory: `export <head> { …bundle…; return { its exports } }`.
 * Fails loud when the bundle still imports a file (a factory cannot hold an import).
 */
export async function asFactory(file, head) {
  await init
  const code = readFileSync(file, 'utf8')
  const [imports, exports] = parse(code)
  if (imports.some((i) => i.d === -1)) throw new Error(`${file}: still imports ${imports.map((i) => i.n).join(', ')}; it must be self-contained`)
  const tail = /export\s*\{[^{}]*\}\s*;?\s*$/.exec(code)
  if (!tail || exports.some((e) => !e.ln)) throw new Error(`${file}: no single export list at its end`)
  const returned = exports.map((e) => `${js(e.n)}: ${e.ln}`).join(', ')
  writeFileSync(file, `export ${head} {\n${code.slice(0, tail.index)}\nreturn { ${returned} }\n}\n`)
}

/** A module's client entry: `createIsland(uiKit)` → the entry (`IslandClientEntry`). */
export const asIslandFactory = (file) => asFactory(file, `async function createIsland(${KIT_ARG})`)
/** The kit: `createUiKit()` → `{ uiKit }`, a fresh instance per call. */
export const asUiKitFactory = (file) => asFactory(file, 'function createUiKit()')

export const sha256Of = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
