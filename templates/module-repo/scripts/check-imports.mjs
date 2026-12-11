#!/usr/bin/env node
// R1 (plan/phase-module-repos.md §2): a module imports the vendored SDK (vendor/eigen-sdk/), its own
// files and the npm packages its package.json declares, nothing else: no `$lib/*`, no `$app/*`, no
// path that leaves the module, no undeclared package. The same file runs in a module repo
// (`npm run check:imports`) and in the core (scripts/module-extract.sh refuses a module it fails).
//   node scripts/check-imports.mjs [<module dir>]     (default: the current directory)
// Exit 0 when clean, 1 with one line per offending import.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { builtinModules } from 'node:module'
import path from 'node:path'

const SOURCE = /\.(ts|js|mjs|cjs|svelte)$/
const SKIP_DIRS = new Set(['node_modules', 'vendor', 'dist', '.git', '.svelte-kit', '.core'])
const BUILTINS = new Set(builtinModules)
// The SvelteKit names the module build itself provides to islands (the core's
// scripts/module-build/rules.mjs CLIENT_SHIMS): part of the build contract, not core source.
// Everything else starting with `$` (`$lib/*` above all) is a core import and refused.
const BUILD_SHIMS = new Set([
  '$app/navigation',
  '$app/forms',
  '$app/state',
  '$app/stores',
  '$app/paths',
  '$app/environment',
  '$env/dynamic/public',
])
// Import syntax only (structure, not meaning): static import/export … from, bare import, dynamic import().
const PATTERNS = [
  /\b(?:import|export)\s[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/g,
  /\bimport\s*['"]([^'"]+)['"]/g,
  /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
]

/** Every import specifier in one source text. */
export function specifiers(text) {
  const out = new Set()
  for (const re of PATTERNS) for (const m of text.matchAll(re)) out.add(m[1])
  return [...out]
}

function walk(dir, root, out) {
  for (const name of readdirSync(dir).sort()) {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) {
      if (dir === root && SKIP_DIRS.has(name)) continue
      if (name === 'node_modules') continue
      walk(full, root, out)
    } else if (SOURCE.test(name)) out.push(full)
  }
  return out
}

/** The package name of a bare specifier (`@scope/pkg/x` → `@scope/pkg`). */
const packageOf = (spec) => (spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0])

/** The offending imports of the module at `root`, as `{ file, spec, reason }`. */
export function checkImports(root) {
  root = path.resolve(root)
  if (!existsSync(root) || !statSync(root).isDirectory()) throw new Error(`${root} is not a directory`)
  const pkgFile = path.join(root, 'package.json')
  const pkg = existsSync(pkgFile) ? JSON.parse(readFileSync(pkgFile, 'utf8')) : {}
  const declared = new Set([
    ...Object.keys(pkg.dependencies ?? {}),
    ...Object.keys(pkg.devDependencies ?? {}),
    ...Object.keys(pkg.peerDependencies ?? {}),
  ])
  const problems = []
  for (const file of walk(root, root, [])) {
    for (const spec of specifiers(readFileSync(file, 'utf8'))) {
      const rel = path.relative(root, file)
      if (spec.startsWith('.') || spec.startsWith('/')) {
        const target = path.resolve(path.dirname(file), spec)
        if (target !== root && !target.startsWith(root + path.sep))
          problems.push({ file: rel, spec, reason: 'leaves the module directory' })
      } else if (BUILD_SHIMS.has(spec)) {
        continue
      } else if (spec.startsWith('$')) {
        problems.push({ file: rel, spec, reason: 'core alias: import it from vendor/eigen-sdk/ instead' })
      } else if (spec.startsWith('node:') || BUILTINS.has(spec)) {
        continue
      } else if (!declared.has(packageOf(spec))) {
        problems.push({ file: rel, spec, reason: `package "${packageOf(spec)}" is not in package.json` })
      }
    }
  }
  return problems
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const root = process.argv[2] ?? process.cwd()
  let problems
  try {
    problems = checkImports(root)
  } catch (err) {
    console.error(`✗ ${err instanceof Error ? err.message : err}`)
    process.exit(2)
  }
  for (const p of problems) console.error(`✗ ${p.file}: "${p.spec}" ${p.reason}`)
  if (problems.length) {
    console.error(`✗ ${problems.length} import(s) outside the SDK, the module's own files and its npm packages (R1)`)
    process.exit(1)
  }
  console.log('✓ imports: SDK, own files and declared packages only')
}
