#!/usr/bin/env node
// Copies the SDK (contracts/sdk/, every file and subfolder except the core's own *.spec.ts) into a
// module's vendor/eigen-sdk/ (plan/phase-module-repos.md D2), replacing what was there, and writes
//   vendor/eigen-sdk/.sdk-version   the coreApi version it came from (contracts/core-api.lock.json)
//   vendor/eigen-sdk/.sdk-commit    the core commit it came from (a module repo's release builds against it)
//   node scripts/sdk-vendor.mjs <module dir>
// Fails loudly on a missing source or target, on a target that is not a module (no release.json or
// module.yaml), and on uncommitted changes under contracts/sdk/ (the commit would not describe the copy).
//
// The UI kit (contracts/sdk/official/ui/) re-exports core sources through `$lib/...`, which only the core
// resolves. So the vendored copy is made self-contained (a module repo typechecks and tests with no core
// checkout; its release build still uses the real core at .sdk-commit):
//  - the kit's `$lib` imports and everything they import in turn (relative and `$lib`) are copied to
//    vendor/eigen-sdk/official/ui/core/<their path in the core>, so relative imports between them hold;
//    every `$lib/x` in a vendored file is rewritten to the relative path of core/src/lib/x;
//  - the island shims (contracts/sdk/island-shims.json) stay `$app/*` / `$env/dynamic/public` imports,
//    as the module build provides them; their implementations (src/lib/module-kit/shims, the files the
//    build maps them to) are vendored the same way, so a module repo's tsconfig paths and vitest alias
//    point the names at them (templates/module-repo);
//  - `$lib/paraglide/*` is generated, not source: the core's paraglide compiler runs on the core's
//    inlang settings with only the message keys the vendored files use (`m.<key>`), into core/src/lib/paraglide;
//  - core/manifest.json lists every vendored core file with its source path and sha256, the generated
//    paraglide files and keys, the shim map and the npm packages the copies import (with the core's range).
//
// The office model (contracts/sdk/official/office/, ~1.5 MB: xlsx/docx/pptx models, ooxml, pdf edit and
// annotate, the readers) is an SDK subpath outside the barrel (`eigen-sdk/official/office/...`). It is
// vendored only into a module whose own code imports that subpath (orchestrator decision 2026-12-11), so
// other module repos don't carry it. No other SDK file may import it (the barrel never re-exports it),
// and a module that imports it gets a loud error if the copy is missing.
// The copy is bounded: only src/lib/** (never a `server` folder or *.server.* file) and
// contracts/official-module.ts may be reached, at most MAX_FILES files / MAX_BYTES bytes, and any other
// `$` import fails. Each failure names the import and the chain that reached it.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { builtinModules, createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const REPO = path.resolve(import.meta.dirname, '..')
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
export const VENDOR_DIR = path.join('vendor', 'eigen-sdk')
/** Where the kit's core sources land inside vendor/eigen-sdk/. */
export const UI_CORE_DIR = 'official/ui/core'
const UI_DIR = 'official/ui'
/** Core paths the kit may reach (repo-relative). */
const ALLOWED = [(p) => p.startsWith('src/lib/'), (p) => p === 'contracts/official-module.ts']
const SERVER_ONLY = (p) => p.split('/').includes('server') || /\.server\.[a-z]+$/.test(p)
/**
 * The kit's reach, bounded so a stray import can't drag half the core into every module repo. Raised
 * from 40 / 160 KB (2026-12-11) once the kit held the domain panels (DNS records via email/platform/dns),
 * PageHeader (area tabs, capabilities), voice dictation (microphone, clips) and sortable tables: 64 files /
 * ~204 KB then, with headroom for small growth. Raised again the same day to 96 / 288 KB when contribute
 * added the popover and Enter-to-send (74 files / ~209 KB): waves 5 (calendar, calls, messages, brand,
 * website, drive) will add more kit pieces. Raised a third time the same day to 128 / 352 KB for wave 5's
 * messages/calls groundwork: dialogs, avatar, public frame, PWA badge + notifications banner (push client),
 * event-form sections + guest picker, presence keepers (their bridges' sources), the voice extension
 * (voice messages, clip speech, microphone, dictation field) — 108 files / ~301 KB then; the rest is
 * headroom for the calendar/brand/website kit pieces landing in parallel. Raised a fourth time the same
 * day to 160 / 448 KB when co-workers merged after messages and calls: the messages/calls kit pieces
 * (ModuleEmbed and its island host, presence views, call feed/presence bridges) plus co-workers' (org
 * diagram, action feedback, @handle chip, avatar crop, AI-usage period/format) measured 139 files /
 * 384,824 bytes; the rest is headroom for drive (the last wave-5 merge). Raised a fifth time (2026-12-15)
 * to 200 / 640 KB for the CRM's records UI (plan/phase-crm.md C2: table, board, toolbar, record page,
 * their editors and view rules in src/lib/components/records, 20 files / ~138 KB): 156 files / 414,734
 * bytes before, 176 files / ~553 KB with it; the rest is headroom for the CRM / Contacts pages built on it.
 * Raise again only deliberately, with the reason here.
 * Raised 2026-12-19 (owner: forms use shadcn-svelte's own parts, not hand-built ones): Select, Switch,
 * Command (+ input-group), Toggle Group, Field, Button Group and Badge take the kit to 234 files / ~616 KB.
 * Raised 2026-12-21 (owner: shadcn for everything — The kit): Heading/Text, Avatar, Item, Empty, Kbd and
 * Spinner take it to 291 files / ~659 KB; 340 leaves room for the kit's next parts (Sheet, Tooltip use).
 * Raised 2026-12-22 (owner: the date picker is shadcn's Calendar, in every date field): Calendar and the date
 * field add 21 small files, 359 files / ~735 KB.
 */
export const MAX_FILES = 400
export const MAX_BYTES = 800_000
const PARAGLIDE = '$lib/paraglide/'
/**
 * SvelteKit's generated route types. A module repo has no route manifest, so a type-only import of it
 * is vendored as APP_TYPES_FILE (Pathname = string, which the $app/paths shim takes). Any other kind of
 * import of it, or another name from it, is refused.
 */
const APP_TYPES = '$app/types'
const APP_TYPES_NAMES = new Set(['Pathname'])
export const APP_TYPES_FILE = 'app-types.ts'
const APP_TYPES_SOURCE = `// Written by the core's scripts/sdk-vendor.mjs: SvelteKit's $app/types for a repo without the core's routes.\nexport type Pathname = string\n`
const SOURCE = /\.(ts|js|mjs|svelte)$/
/** The SDK subpath that is vendored only on demand (see the header). */
export const OFFICE_DIR = 'official/office'
const OFFICE_SPEC = `eigen-sdk/${OFFICE_DIR}`
const BUILTINS = new Set(builtinModules)

const isDir = (p) => existsSync(p) && statSync(p).isDirectory()
const posix = (p) => p.split(path.sep).join('/')
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex')

// Import syntax only (structure, not meaning), as templates/module-repo/scripts/check-imports.mjs.
const PATTERNS = [
  // A specifier never spans lines (`"contacts.import": {` in a type is no import).
  // A statement starts the line (or follows `;`); the import clause holds only names, braces,
  // commas, `*` and `as`/`type`, so `tools['contacts.import']` or a string "…import" never matches.
  /(?:^|[\n;])[ \t]*(?:import|export)\s[\w\s{},*$]*?\bfrom\s*['"]([^'"\n]+)['"]/g,
  /(?:^|[\n;])[ \t]*import\s*['"]([^'"\n]+)['"]/g,
  /(?<![\w.$])import\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g,
]
export function specifiers(text) {
  const out = new Set()
  for (const re of PATTERNS) for (const m of text.matchAll(re)) out.add(m[1])
  return [...out]
}
const rewriteSpecifiers = (text, map) => {
  let out = text
  for (const re of PATTERNS) out = out.replace(re, (whole, spec) => (map.has(spec) ? whole.replace(spec, map.get(spec)) : whole))
  return out
}
const packageOf = (spec) => (spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0])

/** The file a core import path names (TS/Svelte resolution: `.js` → `.ts`, extensionless, index). */
function resolveFile(base) {
  const candidates = [base, base.replace(/\.js$/, '.ts'), `${base}.ts`, `${base}.js`, `${base}.svelte.ts`, path.join(base, 'index.ts'), path.join(base, 'index.js')]
  return candidates.find((c) => existsSync(c) && statSync(c).isFile()) ?? null
}

/** The core's island-shim implementation files (scripts/module-build/rules.mjs CLIENT_SHIMS). */
async function coreShimFiles(repo) {
  const { CLIENT_SHIMS } = await import(pathToFileURL(path.join(repo, 'scripts/module-build/rules.mjs')).href)
  return Object.fromEntries(Object.entries(CLIENT_SHIMS).map(([spec, file]) => [spec, `src/lib/module-kit/shims/${file}`]))
}

/** Runs the core's paraglide compiler (its own install) on `project` into `outdir`. */
async function coreParaglideCompile(repo, project, outdir) {
  const require = createRequire(path.join(repo, 'package.json'))
  let entry
  try {
    entry = require.resolve('@inlang/paraglide-js')
  } catch {
    throw new Error(`@inlang/paraglide-js is not installed in ${repo} (run npm ci there): the kit's $lib/paraglide is generated by it`)
  }
  const { compile } = await import(pathToFileURL(entry).href)
  await compile({ project, outdir })
  const pkg = JSON.parse(readFileSync(path.join(path.dirname(entry), '..', 'package.json'), 'utf8'))
  return pkg.version
}

/**
 * Follows `roots` (absolute files) through their relative and `$lib` imports inside `repo`.
 * Returns { files: Map<repoRel, chain>, paraglide: Set<'$lib/paraglide/…' specs>, messageKeys: Set, packages: Set }.
 */
function closure({ repo, roots, shims }) {
  const files = new Map()
  const paraglide = new Set()
  const messageKeys = new Set()
  const packages = new Set()
  const queue = roots.map((file) => ({ file, chain: [posix(path.relative(repo, file))] }))
  while (queue.length) {
    const { file, chain } = queue.shift()
    const rel = posix(path.relative(repo, file))
    if (files.has(rel)) continue
    files.set(rel, chain)
    const text = readFileSync(file, 'utf8')
    const where = () => chain.join(' → ')
    for (const spec of specifiers(text)) {
      let target
      if (spec.startsWith(PARAGLIDE)) {
        paraglide.add(spec)
        if (/^\$lib\/paraglide\/messages(\.js)?$/.test(spec)) {
          if (!/\bimport\s*\{\s*m\s*\}\s*from\s*['"]\$lib\/paraglide\/messages/.test(text))
            throw new Error(`${rel} imports ${spec} other than as \`import { m } from …\`; the vendored catalog is cut to the m.<key> it names (${where()})`)
          if (/\bm\s*\[/.test(text)) throw new Error(`${rel} reads messages as m[…]; the vendored catalog needs literal m.<key> (${where()})`)
          // Every m.<key>, called or passed on (`readError(res, m.key)`, `{ A: m.key }`).
          for (const m of text.matchAll(/(?<![\w$.])m\.([A-Za-z_$][\w$]*)/g)) messageKeys.add(m[1])
        }
        continue
      }
      if (spec === APP_TYPES) {
        const uses = [...text.matchAll(/\bimport\s+(type\s+)?\{([^}]*)\}\s*from\s*['"]\$app\/types['"]/g)]
        const names = uses.flatMap((u) => u[2].split(',').map((n) => n.trim()).filter(Boolean))
        if (!uses.length || uses.some((u) => !u[1]) || names.some((n) => !APP_TYPES_NAMES.has(n)))
          throw new Error(`${rel} imports ${APP_TYPES} other than as \`import type { ${[...APP_TYPES_NAMES].join(', ')} } from …\` (${where()})`)
        continue
      }
      if (spec === '$lib' || spec.startsWith('$lib/')) target = resolveFile(path.join(repo, 'src/lib', spec.slice(5)))
      else if (Object.hasOwn(shims, spec)) continue // provided by the build; its implementation is a root of its own
      else if (spec.startsWith('$')) throw new Error(`${rel} imports ${spec}: only $lib/* and the island shims (${Object.keys(shims).join(', ')}) can be vendored (${where()})`)
      else if (spec.startsWith('.')) target = resolveFile(path.resolve(path.dirname(file), spec))
      else if (spec === 'eigen-sdk' || spec.startsWith('eigen-sdk/')) {
        // The SDK's one specifier: the module repo maps it to vendor/eigen-sdk/, the core to contracts/sdk/.
        const sdkFile = resolveFile(path.join(repo, 'contracts/sdk', spec.slice('eigen-sdk'.length)))
        if (!sdkFile) throw new Error(`${rel} imports ${spec}, which resolves to no file in contracts/sdk (${where()})`)
        queue.push({ file: sdkFile, chain: [...chain, posix(path.relative(repo, sdkFile))] })
        continue
      }
      else {
        if (!spec.startsWith('node:') && !BUILTINS.has(spec)) packages.add(packageOf(spec))
        continue
      }
      if (!target) throw new Error(`${rel} imports ${spec}, which resolves to no file in the core (${where()})`)
      const targetRel = posix(path.relative(repo, target))
      if (targetRel.startsWith('contracts/sdk/')) {
        // Already vendored as part of the SDK; only the SDK's own files may name it relatively.
        if (!rel.startsWith('contracts/sdk/')) throw new Error(`${rel} imports ${spec} (the SDK) by a relative path, which breaks once vendored (${where()})`)
        queue.push({ file: target, chain: [...chain, targetRel] })
        continue
      }
      if (targetRel.startsWith('..') || !ALLOWED.some((ok) => ok(targetRel)) || SERVER_ONLY(targetRel) || /\.(spec|test)\./.test(targetRel))
        throw new Error(`the UI kit would pull in ${targetRel} (${rel} imports ${spec}; ${where()}): only src/lib/** outside server code and contracts/official-module.ts may be vendored`)
      queue.push({ file: target, chain: [...chain, targetRel] })
    }
  }
  return { files, paraglide, messageKeys, packages }
}

/** Compiles the core's inlang project, cut to `keys`, and copies the output to `outdir`. */
async function vendorParaglide({ repo, keys, outdir, compile }) {
  const settingsFile = path.join(repo, 'project.inlang', 'settings.json')
  const settings = JSON.parse(readFileSync(settingsFile, 'utf8'))
  const pattern = settings['plugin.inlang.messageFormat']?.pathPattern
  if (typeof pattern !== 'string' || !pattern.includes('{locale}')) throw new Error(`${settingsFile}: plugin.inlang.messageFormat.pathPattern must name {locale}`)
  if (!Array.isArray(settings.locales) || !settings.locales.includes(settings.baseLocale)) throw new Error(`${settingsFile}: locales must include baseLocale`)
  const tmp = mkdtempSync(path.join(tmpdir(), 'sdk-vendor-paraglide-'))
  try {
    const project = path.join(tmp, 'project.inlang')
    mkdirSync(project)
    writeFileSync(path.join(project, 'settings.json'), JSON.stringify(settings, null, 2))
    for (const locale of settings.locales) {
      const rel = pattern.replace('{locale}', locale)
      const catalog = JSON.parse(readFileSync(path.resolve(repo, 'project.inlang', '..', rel), 'utf8'))
      const cut = { $schema: catalog.$schema }
      for (const key of [...keys].sort()) {
        if (!Object.hasOwn(catalog, key)) {
          if (locale === settings.baseLocale) throw new Error(`message ${key} is used by the vendored UI kit but missing from ${rel}`)
          continue
        }
        cut[key] = catalog[key]
      }
      const dest = path.resolve(tmp, rel)
      mkdirSync(path.dirname(dest), { recursive: true })
      writeFileSync(dest, `${JSON.stringify(cut, null, 2)}\n`)
    }
    const out = path.join(tmp, 'out')
    const version = await compile(repo, project, out)
    rmSync(outdir, { recursive: true, force: true })
    // The generator's .gitignore (`*`) would keep the vendored copy out of the module repo's git.
    const notVendored = new Set(['.gitignore', '.prettierignore', 'README.md'])
    cpSync(out, outdir, { recursive: true, filter: (src) => !(path.dirname(src) === out && notVendored.has(path.basename(src))) })
    return version
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}

const listFiles = (dir, base = dir, out = []) => {
  for (const name of readdirSync(dir).sort()) {
    const full = path.join(dir, name)
    if (isDir(full)) listFiles(full, base, out)
    else out.push(posix(path.relative(base, full)))
  }
  return out
}

/**
 * Makes the vendored UI kit self-contained (see the header). `dest` is vendor/eigen-sdk/. Returns the
 * manifest it wrote.
 */
export async function vendorUiKit({ repo, dest, commit, shims, sdkPackages = [], compileParaglide = coreParaglideCompile }) {
  // Which vendored SDK files reach the core: only the kit may.
  const sdkFiles = listFiles(dest).filter((f) => SOURCE.test(f))
  const roots = []
  for (const f of sdkFiles) {
    const libSpecs = specifiers(readFileSync(path.join(dest, f), 'utf8')).filter((s) => s === '$lib' || s.startsWith('$lib/'))
    if (!libSpecs.length) continue
    if (!f.startsWith(`${UI_DIR}/`)) throw new Error(`contracts/sdk/${f} imports ${libSpecs[0]}: only the UI kit (contracts/sdk/${UI_DIR}/) may reach core sources`)
    roots.push(f)
  }
  if (!roots.length) return null
  const coreRoots = [...roots.map((f) => path.join(repo, 'contracts/sdk', f)), ...Object.values(shims).map((f) => path.join(repo, f))]
  for (const f of coreRoots) if (!existsSync(f)) throw new Error(`${f} does not exist`)
  const { files, paraglide, messageKeys, packages } = closure({ repo, roots: coreRoots, shims })
  const coreFiles = [...files.keys()].filter((f) => !f.startsWith('contracts/sdk/'))
  const bytes = coreFiles.reduce((n, f) => n + statSync(path.join(repo, f)).size, 0)
  if (coreFiles.length > MAX_FILES || bytes > MAX_BYTES)
    throw new Error(`the UI kit would vendor ${coreFiles.length} core files / ${bytes} bytes (limit ${MAX_FILES} / ${MAX_BYTES}); the largest chains:\n${coreFiles.slice(-5).map((f) => `  ${files.get(f).join(' → ')}`).join('\n')}`)

  const coreDir = path.join(dest, UI_CORE_DIR)
  rmSync(coreDir, { recursive: true, force: true })
  const libDir = path.join(coreDir, 'src/lib')
  const rewrite = (text, at) => {
    const map = new Map()
    for (const spec of specifiers(text)) {
      if (spec === APP_TYPES) {
        let rel = posix(path.relative(path.dirname(at), path.join(coreDir, APP_TYPES_FILE.replace(/\.ts$/, ''))))
        if (!rel.startsWith('.')) rel = `./${rel}`
        map.set(spec, rel)
        continue
      }
      if (spec !== '$lib' && !spec.startsWith('$lib/')) continue
      let rel = posix(path.relative(path.dirname(at), path.join(libDir, spec.slice(5))))
      if (!rel.startsWith('.')) rel = `./${rel}`
      map.set(spec, rel)
    }
    return rewriteSpecifiers(text, map)
  }
  const manifestFiles = []
  mkdirSync(coreDir, { recursive: true })
  writeFileSync(path.join(coreDir, APP_TYPES_FILE), APP_TYPES_SOURCE)
  for (const f of coreFiles.sort()) {
    const source = readFileSync(path.join(repo, f))
    const at = path.join(coreDir, f)
    mkdirSync(path.dirname(at), { recursive: true })
    writeFileSync(at, rewrite(source.toString('utf8'), at))
    manifestFiles.push({ path: posix(path.relative(dest, at)), source: f, sha256: sha256(source) })
  }
  for (const f of roots) {
    const at = path.join(dest, f)
    writeFileSync(at, rewrite(readFileSync(at, 'utf8'), at))
  }

  let generated = null
  if (paraglide.size) {
    for (const spec of paraglide)
      if (!/^\$lib\/paraglide\/(runtime|messages)(\.js)?$/.test(spec)) throw new Error(`the UI kit imports ${spec}; only $lib/paraglide/runtime and $lib/paraglide/messages are vendored`)
    const outdir = path.join(libDir, 'paraglide')
    const version = await vendorParaglide({ repo, keys: messageKeys, outdir, compile: compileParaglide })
    generated = {
      paraglide: {
        compiler: version,
        settings: 'project.inlang/settings.json',
        messages: [...messageKeys].sort(),
        files: listFiles(outdir).map((f) => ({ path: posix(path.relative(dest, path.join(outdir, f))), sha256: sha256(readFileSync(path.join(outdir, f))) })),
      },
    }
  }

  const corePkg = JSON.parse(readFileSync(path.join(repo, 'package.json'), 'utf8'))
  const ranges = { ...corePkg.dependencies, ...corePkg.devDependencies }
  const lock = existsSync(path.join(repo, 'package-lock.json')) ? JSON.parse(readFileSync(path.join(repo, 'package-lock.json'), 'utf8')) : { packages: {} }
  const npm = {}
  const types = []
  // Every npm package a vendored file imports (the kit's core sources and the SDK's own files, e.g.
  // brand-theme → culori), with what types it: the core's @types/<pkg> range or its src/types/<pkg>.d.ts
  // (copied to vendor/eigen-sdk/types/). The module repo declares them all (scripts/module-extract.mjs).
  for (const name of [...new Set([...packages, ...sdkPackages])].sort()) {
    const range = ranges[name] ?? (lock.packages?.[`node_modules/${name}`]?.version && `^${lock.packages[`node_modules/${name}`].version}`)
    if (!range) throw new Error(`the vendored SDK imports the npm package ${name}, which the core neither declares nor has installed`)
    npm[name] = range
    const typesPkg = `@types/${name.startsWith('@') ? name.slice(1).replace('/', '__') : name}`
    if (ranges[typesPkg]) npm[typesPkg] = ranges[typesPkg]
    const decl = path.join(repo, 'src/types', `${name}.d.ts`)
    if (existsSync(decl)) {
      const at = path.join(dest, 'types', `${name}.d.ts`)
      mkdirSync(path.dirname(at), { recursive: true })
      cpSync(decl, at)
      types.push({ path: posix(path.relative(dest, at)), source: posix(path.relative(repo, decl)), sha256: sha256(readFileSync(decl)) })
    }
  }
  const manifest = {
    $comment: 'Written by the core\'s scripts/sdk-vendor.mjs: the core sources the UI kit reaches, copied with $lib rewritten to relative paths. Never edit; re-vendor.',
    commit,
    files: manifestFiles,
    generated,
    shims: Object.fromEntries(Object.entries(shims).map(([spec, f]) => [spec, posix(path.join(UI_CORE_DIR, f))])),
    packages: npm,
    types,
  }
  writeFileSync(path.join(coreDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  return manifest
}

/** Whether the module's own sources (not vendor/, node_modules/ or dot folders) import eigen-sdk/official/office. */
export function importsOffice(target) {
  const walk = (dir) => {
    for (const name of readdirSync(dir).sort()) {
      if (name.startsWith('.') || name === 'node_modules' || name === 'vendor') continue
      const full = path.join(dir, name)
      if (isDir(full)) {
        if (walk(full)) return true
      } else if (SOURCE.test(name) && specifiers(readFileSync(full, 'utf8')).some((s) => s === OFFICE_SPEC || s.startsWith(`${OFFICE_SPEC}/`))) return true
    }
    return false
  }
  return walk(target)
}

/**
 * Replaces `<target>/vendor/eigen-sdk/` with the files of `source` (recursively, specs excluded), makes
 * the UI kit self-contained from the core at `repo` (vendorUiKit) and writes .sdk-version and
 * .sdk-commit. Returns the vendored SDK paths (the copy of `source`), sorted.
 */
export async function vendorSdk({ source, target, coreApi, commit, repo = REPO, shims, compileParaglide }) {
  if (!isDir(source)) throw new Error(`SDK source ${source} does not exist or is not a directory`)
  if (!readdirSync(source).length) throw new Error(`SDK source ${source} is empty`)
  if (!isDir(target)) throw new Error(`target ${target} does not exist or is not a directory`)
  if (!existsSync(path.join(target, 'release.json')) && !existsSync(path.join(target, 'module.yaml')))
    throw new Error(`target ${target} is not a module: it has neither release.json nor module.yaml`)
  if (!SEMVER.test(coreApi ?? '')) throw new Error(`coreApi must be MAJOR.MINOR.PATCH, got ${JSON.stringify(coreApi)}`)
  if (!/^[0-9a-f]{40}$/.test(commit ?? '')) throw new Error(`commit must be a 40-hex commit, got ${JSON.stringify(commit)}`)
  const office = importsOffice(target)
  if (office && !isDir(path.join(source, OFFICE_DIR)))
    throw new Error(`${target} imports ${OFFICE_SPEC}, but the SDK source has no ${OFFICE_DIR}/ to vendor`)
  const dest = path.join(target, VENDOR_DIR)
  rmSync(dest, { recursive: true, force: true })
  mkdirSync(dest, { recursive: true })
  const files = []
  const officeDir = path.join(source, OFFICE_DIR)
  const inOffice = (src) => src === officeDir || src.startsWith(`${officeDir}${path.sep}`)
  cpSync(source, dest, {
    recursive: true,
    filter: (src) => {
      if (!office && inOffice(src)) return false
      if (isDir(src)) return true
      if (src.endsWith('.spec.ts')) return false
      files.push(posix(path.relative(source, src)))
      return true
    },
  })
  if (!files.length) throw new Error(`SDK source ${source} has no files besides specs`)
  // The barrel and every other SDK file stay free of the office subpath, so a module without it builds.
  for (const f of files) {
    if (f.startsWith(`${OFFICE_DIR}/`) || !SOURCE.test(f)) continue
    for (const spec of specifiers(readFileSync(path.join(dest, f), 'utf8'))) {
      const hit = spec === OFFICE_SPEC || spec.startsWith(`${OFFICE_SPEC}/`) || (spec.startsWith('.') && posix(path.relative(dest, path.resolve(path.dirname(path.join(dest, f)), spec))).startsWith(OFFICE_DIR))
      if (hit) throw new Error(`contracts/sdk/${f} imports ${spec}: only modules may import the office subpath (${OFFICE_SPEC}); the rest of the SDK never does`)
    }
  }
  if (office && !isDir(path.join(dest, OFFICE_DIR))) throw new Error(`${target} imports ${OFFICE_SPEC}, but ${path.join(dest, OFFICE_DIR)} was not vendored`)
  const sdkPackages = new Set()
  for (const f of files) {
    if (!SOURCE.test(f)) continue
    for (const spec of specifiers(readFileSync(path.join(dest, f), 'utf8')))
      if (!/^[.$]/.test(spec) && spec !== 'eigen-sdk' && !spec.startsWith('eigen-sdk/') && !spec.startsWith('node:') && !BUILTINS.has(spec)) sdkPackages.add(packageOf(spec))
  }
  await vendorUiKit({ repo, dest, commit, shims: shims ?? (await coreShimFiles(repo)), sdkPackages: [...sdkPackages], ...(compileParaglide ? { compileParaglide } : {}) })
  writeFileSync(path.join(dest, '.sdk-version'), `${coreApi}\n`)
  writeFileSync(path.join(dest, '.sdk-commit'), `${commit}\n`)
  return files.sort()
}

/** The coreApi version recorded in the core's contract lock. */
export function coreApiVersion(repo = REPO) {
  const lock = JSON.parse(readFileSync(path.join(repo, 'contracts/core-api.lock.json'), 'utf8'))
  if (!SEMVER.test(lock.coreApi ?? '')) throw new Error(`contracts/core-api.lock.json has no valid coreApi (${JSON.stringify(lock.coreApi)})`)
  return lock.coreApi
}

async function main() {
  const target = process.argv[2]
  if (!target || process.argv.length > 3) {
    console.error('usage: node scripts/sdk-vendor.mjs <module dir>')
    process.exit(2)
  }
  const git = (...args) => execFileSync('git', args, { cwd: REPO, encoding: 'utf8' }).trim()
  const dirty = git('status', '--porcelain', '--', 'contracts/sdk', 'src/lib', 'contracts/official-module.ts', 'project.inlang', 'messages')
  if (dirty) throw new Error(`the SDK or the core sources its UI kit vendors have uncommitted changes; commit them first so .sdk-commit names the vendored code:\n${dirty}`)
  const files = await vendorSdk({
    source: path.join(REPO, 'contracts/sdk'),
    target: path.resolve(target),
    coreApi: coreApiVersion(),
    commit: git('rev-parse', 'HEAD'),
  })
  const manifestFile = path.join(path.resolve(target), VENDOR_DIR, UI_CORE_DIR, 'manifest.json')
  if (!existsSync(manifestFile)) throw new Error(`${manifestFile} was not written: contracts/sdk/${UI_DIR} reaches no core source`)
  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'))
  const office = files.filter((f) => f.startsWith(`${OFFICE_DIR}/`)).length
  console.log(`✓ vendored ${files.length} SDK files (${office ? `${office} of them the office subpath` : 'no office subpath'}) + ${manifest.files.length} core files of the UI kit (coreApi ${coreApiVersion()}) into ${path.join(path.resolve(target), VENDOR_DIR)}`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  main().catch((err) => {
    console.error(`✗ ${err instanceof Error ? err.message : err}`)
    process.exit(1)
  })
}
