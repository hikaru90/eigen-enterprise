// Test cache (scripts/test-cache/README.md): a Vitest setup file, loaded only when the gate
// records (EE_TEST_DEPS_DIR). It notes the repo files each spec file reads, lists or runs —
// what Vitest's import graph cannot see — so a change to such a file re-runs that spec.
import cp from 'node:child_process'
import { promisify } from 'node:util'
import fs from 'node:fs'
import { createRequire, syncBuiltinESMExports } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, expect } from 'vitest'

type Rec = {
  reads: Set<string>
  dirs: Set<string>
  recursiveDirs: Set<string>
  spawnRepo: boolean
  spawnTmp: boolean
}
type G = typeof globalThis & {
  __eeTestDeps?: { rec: Rec; installed: boolean; appendFileSync: typeof fs.appendFileSync }
}

const out = process.env.EE_TEST_DEPS_DIR
const root = fs.realpathSync(process.cwd())
const g = globalThis as G
const roots = [...new Set([process.cwd(), root])]

/**
 * The modules this spec file's run evaluated (content manifests, manifest.mjs): Vitest's module
 * runner keeps them per file (`evaluatedModules`, reset between files when isolated), plus repo
 * files loaded through `require` (outside the runner). Repo files repo-relative; packages by name.
 * Null when the runner's state is not there (the spec then gets no manifest).
 */
function closure(): { modules: string[]; packages: string[] } | null {
  const state = (globalThis as { __vitest_worker__?: { evaluatedModules?: { idToModuleMap?: Map<string, unknown> } } }).__vitest_worker__
  const map = state?.evaluatedModules?.idToModuleMap
  if (!(map instanceof Map)) return null
  const req = createRequire(import.meta.url)
  const ids = [...map.keys(), ...Object.keys(req.cache)]
  const modules = new Set<string>()
  const packages = new Set<string>()
  for (const id of ids) {
    if (!id || id.startsWith('\0') || id.startsWith('virtual:')) continue
    let p = id.replace(/^file:\/\//, '').replace(/[?#].*$/, '')
    if (p.startsWith('/@fs/')) p = p.slice(4)
    try {
      p = decodeURI(p)
    } catch {
      // keep as is
    }
    const nm = p.lastIndexOf('/node_modules/')
    if (nm !== -1) {
      const rest = p.slice(nm + '/node_modules/'.length).split('/')
      packages.add(rest[0].startsWith('@') ? `${rest[0]}/${rest[1]}` : rest[0])
      continue
    }
    const r = roots.find((x) => p.startsWith(`${x}/`))
    if (r) modules.add(p.slice(r.length + 1))
  }
  return { modules: [...modules].sort(), packages: [...packages].sort() }
}
// Our own checks must not count as the spec's reads.
const exists = fs.existsSync

function rel(p: unknown): string | null {
  let s: string
  if (typeof p === 'string') s = p
  else if (p instanceof URL && p.protocol === 'file:') s = fileURLToPath(p)
  else if (Buffer.isBuffer(p)) s = p.toString()
  else return null
  const abs = path.resolve(s)
  if (!abs.startsWith(`${root}/`)) return null
  const r = abs.slice(root.length + 1)
  if (/(^|\/)(node_modules|\.git|\.svelte-kit|test-results|coverage|build|dist)(\/|$)/.test(r))
    return null
  return r
}

function fresh(): Rec {
  return {
    reads: new Set(),
    dirs: new Set(),
    recursiveDirs: new Set(),
    spawnRepo: false,
    spawnTmp: false,
  }
}

function install(): void {
  const st = g.__eeTestDeps as NonNullable<G['__eeTestDeps']>
  const read = (p: unknown) => {
    const r = rel(p)
    if (r) st.rec.reads.add(r)
  }
  const list = (p: unknown, opts: unknown) => {
    const r = rel(p) ?? (typeof p === 'string' && path.resolve(p) === root ? '' : null)
    if (r === null) return
    const recursive =
      typeof opts === 'object' && opts !== null && (opts as { recursive?: boolean }).recursive
    ;(recursive ? st.rec.recursiveDirs : st.rec.dirs).add(r)
  }
  const wrap = <T extends object>(obj: T, name: string, note: (args: unknown[]) => void) => {
    const o = obj as Record<string, unknown>
    const orig = o[name]
    if (typeof orig !== 'function') return
    const noted = (fn: (...a: unknown[]) => unknown) =>
      function (this: unknown, ...args: unknown[]) {
        note(args)
        return fn.apply(this, args)
      }
    const wrapped = noted(orig as (...a: unknown[]) => unknown)
    // Keep what hangs on the original: util.promisify.custom above all (promisify(execFile)
    // resolves { stdout, stderr } only through it), noted like the function itself.
    for (const key of Reflect.ownKeys(orig)) {
      if (key === 'length' || key === 'name' || key === 'prototype') continue
      const v = (orig as unknown as Record<PropertyKey, unknown>)[key]
      ;(wrapped as unknown as Record<PropertyKey, unknown>)[key] =
        key === promisify.custom && typeof v === 'function'
          ? noted(v as (...a: unknown[]) => unknown)
          : v
    }
    o[name] = wrapped
  }
  for (const name of [
    'readFileSync',
    'readFile',
    'existsSync',
    'statSync',
    'lstatSync',
    'stat',
    'lstat',
    'accessSync',
    'access',
    'createReadStream',
    'openSync',
    'open',
    'copyFileSync',
    'copyFile',
    'cpSync',
    'cp',
  ]) {
    wrap(fs, name, (a) => read(a[0]))
  }
  for (const name of ['readFile', 'stat', 'lstat', 'access', 'open', 'copyFile', 'cp'])
    wrap(fs.promises, name, (a) => read(a[0]))
  for (const name of ['readdirSync', 'readdir', 'opendirSync', 'opendir'])
    wrap(fs, name, (a) => list(a[0], a[1]))
  for (const name of ['readdir', 'opendir']) wrap(fs.promises, name, (a) => list(a[0], a[1]))
  for (const name of ['globSync', 'glob']) {
    wrap(fs, name, (a) => {
      const cwd = (a[1] as { cwd?: string } | undefined)?.cwd ?? process.cwd()
      const r = rel(cwd) ?? (path.resolve(cwd) === root ? '' : null)
      if (r !== null) st.rec.recursiveDirs.add(r)
    })
  }
  const spawned = (cmd: unknown, args: unknown, opts: unknown) => {
    const argv = Array.isArray(args) ? args : []
    const o = (Array.isArray(args) ? opts : args) as { cwd?: string | URL } | undefined
    const cwdRaw = o?.cwd ?? process.cwd()
    const cwd = path.resolve(cwdRaw instanceof URL ? fileURLToPath(cwdRaw) : cwdRaw)
    const inRepo = cwd === root || cwd.startsWith(`${root}/`)
    const first = typeof cmd === 'string' ? cmd.trim().split(/\s+/)[0] : ''
    if (inRepo && path.basename(first) === 'git') st.rec.spawnRepo = true
    const words = [...(typeof cmd === 'string' ? cmd.split(/\s+/) : []), ...argv.map(String)]
    for (const w of words) {
      const r = rel(path.resolve(cwd, w))
      if (r && /[./]/.test(w) && exists(path.join(root, r))) {
        st.rec.reads.add(r)
        st.rec.spawnTmp = true
      }
    }
  }
  for (const name of ['execFileSync', 'execFile', 'spawnSync', 'spawn', 'fork'])
    wrap(cp, name, (a) => spawned(a[0], a[1], a[2]))
  for (const name of ['execSync', 'exec']) wrap(cp, name, (a) => spawned(a[0], undefined, a[1]))
  syncBuiltinESMExports()
}

if (out) {
  if (!g.__eeTestDeps) {
    g.__eeTestDeps = { rec: fresh(), installed: false, appendFileSync: fs.appendFileSync }
  }
  const st = g.__eeTestDeps
  // Setup files run once per spec file: each file starts its own record.
  st.rec = fresh()
  if (!st.installed) {
    install()
    st.installed = true
  }
  afterAll(() => {
    const spec = rel(expect.getState().testPath)
    if (!spec) return
    const r = st.rec
    st.appendFileSync(
      path.join(out, `unit-${process.pid}.jsonl`),
      `${JSON.stringify({
        spec,
        reads: [...r.reads].filter((f) => f !== spec).sort(),
        dirs: [...r.dirs].sort(),
        recursiveDirs: [...r.recursiveDirs].sort(),
        spawnRepo: r.spawnRepo,
        spawnTmp: r.spawnTmp,
        ...(closure() ?? { modules: null, packages: [] }),
      })}\n`,
    )
  })
}
