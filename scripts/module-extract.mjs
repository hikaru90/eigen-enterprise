#!/usr/bin/env node
// The node half of scripts/module-extract.sh (plan/phase-module-repos.md §4 step 2):
//   node scripts/module-extract.mjs check <module dir>
//       exit 1 when the module still reaches the core ($lib/*, any other `$` alias but the build's
//       island shims) or leaves its directory (another module, src/, a relative contracts/sdk path: the
//       SDK is imported as `eigen-sdk/…`, which resolves to vendor/eigen-sdk/ in the repo); the R1 check of
//       templates/module-repo/scripts/check-imports.mjs, the same file the module repo's gate runs.
//   node scripts/module-extract.mjs template <template dir> <repo dir> <id>
//       lays the template over the repo (the module's own files win; official.ts, release.json and
//       vendor/ are never laid), substitutes every placeholder (__ID__) and exits 1 when any
//       __PLACEHOLDER__ is left in a laid file or __ID__ anywhere in the repo.
//   node scripts/module-extract.mjs package <module dir> <repo dir>
//       writes <repo dir>/package.json from the template, declaring each npm package the module imports
//       at the version the core's package.json pins (the core resolves them at runtime: same range), and
//       each package the vendored SDK imports (vendor/eigen-sdk/official/ui/core/manifest.json `packages`,
//       so run scripts/sdk-vendor.mjs first): the repo installs everything it typechecks and tests.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { checkImports } from '../templates/module-repo/scripts/check-imports.mjs'

const REPO = path.resolve(import.meta.dirname, '..')
const TEMPLATE = path.join(REPO, 'templates/module-repo')

/** The template's placeholders and their values for module `id`. */
export const placeholders = (id) => ({ __ID__: id })
const PLACEHOLDER = /__[A-Z][A-Z0-9_]*__/g
const NEVER_LAID = new Set(['official.ts', 'release.json'])

const filesUnder = (dir, rel = '', out = []) => {
  for (const name of readdirSync(path.join(dir, rel))) {
    const r = rel ? `${rel}/${name}` : name
    if (name === '.git' || name === 'node_modules') continue
    if (statSync(path.join(dir, r)).isDirectory()) filesUnder(dir, r, out)
    else out.push(r)
  }
  return out
}

/**
 * Lays `templateDir` over `repoDir` for module `id` and returns the laid paths. Throws when a laid
 * file keeps an unknown placeholder or any repo file still carries `__ID__`.
 */
export function layTemplate(templateDir, repoDir, id) {
  if (!/^[a-z][a-z0-9-]*$/.test(id)) throw new Error(`"${id}" is not a module id`)
  const values = placeholders(id)
  const laid = []
  for (const rel of filesUnder(templateDir)) {
    if (NEVER_LAID.has(rel) || rel.startsWith('vendor/')) continue
    const dest = path.join(repoDir, rel)
    if (existsSync(dest)) continue
    mkdirSync(path.dirname(dest), { recursive: true })
    copyFileSync(path.join(templateDir, rel), dest)
    laid.push(rel)
  }
  const left = []
  for (const rel of laid) {
    const file = path.join(repoDir, rel)
    const text = readFileSync(file, 'utf8')
    const out = text.replace(PLACEHOLDER, (m) => values[m] ?? m)
    if (out !== text) writeFileSync(file, out)
    for (const m of out.match(PLACEHOLDER) ?? []) left.push(`${rel}: ${m}`)
  }
  for (const rel of filesUnder(repoDir)) {
    if (laid.includes(rel)) continue
    const buf = readFileSync(path.join(repoDir, rel))
    if (buf.includes('__ID__')) left.push(`${rel}: __ID__`)
  }
  if (left.length) throw new Error(`placeholders left after laying the template:\n  ${left.join('\n  ')}`)
  return laid
}

/** Splits R1 problems into refusals (core or outside reach) and npm packages to declare. */
export function classify(problems) {
  const refused = []
  const packages = new Set()
  for (const p of problems) {
    const m = /^package "(.+)" is not in package\.json$/.exec(p.reason)
    if (m) packages.add(m[1])
    else refused.push(p)
  }
  return { refused, packages: [...packages].sort() }
}

/**
 * The module repo's package.json: the template's, named ee-mod-<id>, with the module's packages and the
 * vendored SDK's (`sdkPackages`, name → range from the vendor manifest).
 */
export function modulePackageJson(id, packages, corePkg, templatePkg, sdkPackages = {}) {
  const coreDeps = { ...corePkg.devDependencies, ...corePkg.dependencies }
  const pkg = structuredClone(templatePkg)
  pkg.name = `ee-mod-${id}`
  const devDeps = { ...pkg.devDependencies }
  const missing = []
  for (const name of packages) {
    if (devDeps[name]) continue
    if (!coreDeps[name]) missing.push(name)
    else devDeps[name] = coreDeps[name]
    // What types the package in the core types it in the module repo too (sdk-vendor does the same for the SDK's).
    const typesPkg = `@types/${name.startsWith('@') ? name.slice(1).replace('/', '__') : name}`
    if (coreDeps[typesPkg] && !devDeps[typesPkg]) devDeps[typesPkg] = coreDeps[typesPkg]
  }
  if (missing.length)
    throw new Error(`the module imports ${missing.join(', ')}, which the core's package.json does not declare: the core could not resolve them at runtime`)
  for (const [name, range] of Object.entries(sdkPackages)) if (!devDeps[name]) devDeps[name] = range
  pkg.devDependencies = Object.fromEntries(Object.entries(devDeps).sort(([a], [b]) => a.localeCompare(b)))
  return pkg
}

/**
 * Copies every `file:` dependency the module repo's package.json declares (taken from the core's, e.g.
 * xlsx's `file:vendor/xlsx-0.20.3.tgz`) from the core checkout into the repo at the same relative path,
 * so `npm install` works standalone. Fails loud when the core has no such file. These tarballs are npm
 * packages, not SDK code: they sit outside the SDK vendor bound (scripts/sdk-vendor.mjs MAX_FILES /
 * MAX_BYTES), and the copy reports their size instead.
 */
export function copyFileDeps(pkg, coreRoot, repoDir) {
  const copied = []
  for (const deps of [pkg.dependencies, pkg.devDependencies, pkg.optionalDependencies]) {
    for (const [name, spec] of Object.entries(deps ?? {})) {
      if (typeof spec !== 'string' || !spec.startsWith('file:')) continue
      const rel = spec.slice('file:'.length)
      const from = path.resolve(coreRoot, rel)
      const relFromCore = path.relative(coreRoot, from)
      if (relFromCore.startsWith('..') || path.isAbsolute(relFromCore))
        throw new Error(`${name}: "${spec}" leaves the core checkout; a module repo cannot carry it`)
      if (!existsSync(from) || !statSync(from).isFile())
        throw new Error(`${name}: "${spec}" — ${from} does not exist in the core checkout: the module repo's npm install would fail`)
      const to = path.join(repoDir, relFromCore)
      mkdirSync(path.dirname(to), { recursive: true })
      copyFileSync(from, to)
      copied.push({ name, path: relFromCore, bytes: statSync(to).size })
    }
  }
  return copied
}

function main() {
  const [cmd, moduleDir, repoDir, id] = process.argv.slice(2)
  if (cmd === 'template' && moduleDir && repoDir && id) {
    const laid = layTemplate(moduleDir, repoDir, id)
    console.log(`✓ template: ${laid.length} file(s) laid, placeholders substituted`)
  } else if (cmd === 'check' && moduleDir) {
    const { refused } = classify(checkImports(moduleDir))
    for (const p of refused) console.error(`✗ ${p.file}: "${p.spec}" ${p.reason}`)
    if (refused.length) {
      console.error(`✗ ${path.basename(moduleDir)} still has ${refused.length} import(s) outside the SDK and its own files: move them onto contracts/sdk/ and import it as eigen-sdk/… first (R1, R5)`)
      process.exit(1)
    }
    console.log(`✓ ${path.basename(moduleDir)} imports only the SDK, its own files and npm packages`)
  } else if (cmd === 'package' && moduleDir && repoDir) {
    const release = JSON.parse(readFileSync(path.join(moduleDir, 'release.json'), 'utf8'))
    const { refused, packages } = classify(checkImports(moduleDir))
    if (refused.length) throw new Error('run `check` first: the module still has refused imports')
    const manifestFile = path.join(repoDir, 'vendor/eigen-sdk/official/ui/core/manifest.json')
    if (!existsSync(manifestFile)) throw new Error(`${manifestFile} does not exist: vendor the SDK (scripts/sdk-vendor.mjs) before writing package.json`)
    const sdkPackages = JSON.parse(readFileSync(manifestFile, 'utf8')).packages
    const pkg = modulePackageJson(
      release.id,
      packages,
      JSON.parse(readFileSync(path.join(REPO, 'package.json'), 'utf8')),
      JSON.parse(readFileSync(path.join(TEMPLATE, 'package.json'), 'utf8')),
      sdkPackages,
    )
    writeFileSync(path.join(repoDir, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`)
    for (const c of copyFileDeps(pkg, REPO, repoDir))
      console.log(`✓ ${c.path} (${c.name}, ${c.bytes} bytes; a file: package, outside the SDK vendor bound)`)
    console.log(`✓ package.json: ${packages.length ? packages.join(', ') : 'no npm packages'} declared for the module, ${Object.keys(sdkPackages).join(', ')} for the vendored SDK`)
  } else {
    console.error('usage: module-extract.mjs template <template dir> <repo dir> <id> | check <module dir> | package <module dir> <repo dir>')
    process.exit(2)
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  try {
    main()
  } catch (err) {
    console.error(`✗ ${err instanceof Error ? err.message : err}`)
    process.exit(1)
  }
}
