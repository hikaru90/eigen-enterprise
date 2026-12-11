// Test cache, content manifests for Vitest (scripts/test-cache/README.md, "Content manifests").
// A spec file that passed leaves a manifest: every input it depended on, with a content hash.
// When one of its last passing manifests matches the content now, the spec is skipped, whatever
// the commits say. The pure part (exported, tested in manifest.spec.ts) builds, digests, matches
// and prunes; the git + file system part (also here, below the line) feeds it.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { E2E_EVERYWHERE, NOT_RUNTIME, RECORDABLE, RUNTIME } from './core.mjs'
import { additiveMigration } from './derive.mjs'
import { cacheDir, root } from './lib.mjs'

/** Passing manifests kept per spec file. */
export const KEEP = 8
export const ABSENT = 'absent'

const sha = (s) => createHash('sha256').update(s).digest('hex')

/** Record file of one spec file in one suite (one file each: parallel sessions never race on a shared file). */
export function recordName(suite, spec) {
  return `${sha(`${suite}\0${spec}`).slice(0, 32)}.json`
}

/**
 * A module id as Vite / Vitest hand it out → `{ file }` (repo-relative), `{ pkg }` (a package
 * under node_modules) or null (virtual modules, files outside the repo).
 * @param {string} id
 * @param {string[]} roots absolute repo roots (the path and its realpath)
 */
export function normalizeModuleId(id, roots) {
  if (!id || id.startsWith('\0') || id.startsWith('virtual:')) return null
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
    return { pkg: rest[0].startsWith('@') ? `${rest[0]}/${rest[1]}` : rest[0] }
  }
  for (const r of roots) if (p.startsWith(`${r}/`)) return { file: p.slice(r.length + 1) }
  return null
}

/**
 * Generated files whose content is covered elsewhere: the Paraglide output (messages by key,
 * the rest by the toolchain: project.inlang/settings.json + the lockfile) and Vite's dep cache.
 * @param {string} file repo-relative
 */
export function coveredElsewhere(file) {
  return file.startsWith('src/lib/paraglide/') || file.startsWith('.svelte-kit/cache/')
}

/** Modules that open database connections (and the drivers they load): reaching one makes the schema an input. */
const DB_FILES = new Set([
  'src/lib/server/db/index.ts',
  'src/lib/server/db/context.ts',
  'src/lib/server/db/request-db.ts',
  'src/lib/server/db/tenant-session.ts',
  'src/lib/server/db/pool-gate.ts',
  'src/lib/server/db/auth-db.ts',
  'src/lib/module-host/context.ts',
  'src/lib/module-host/migrations.ts',
  'modules/search-console/db-store.ts',
])
const DB_PACKAGES = new Set(['postgres', 'pg', 'pg-pool', 'drizzle-kit'])

/**
 * True when the closure reaches the database layer.
 * @param {string[]} files repo-relative closure
 * @param {string[]} packages packages the run loaded
 */
export function reachesDb(files, packages) {
  return files.some((f) => DB_FILES.has(f) || f === 'scripts/migrate.mjs') || packages.some((p) => DB_PACKAGES.has(p))
}

/**
 * Why a module's source keeps the browser graph from being complete (a dynamic import whose
 * target is computed at run time, a URL-resolved asset), or null. Structure, not meaning: the
 * module graph records `import('literal')` and template imports Vite expands to a glob.
 * @param {string} text
 */
export function graphGap(text) {
  for (const m of text.matchAll(/\bimport\s*\(\s*(\S)/g)) {
    const c = m[1]
    if (c === "'" || c === '"') continue
    if (c === '`') {
      const rest = text.slice(/** @type {number} */ (m.index) + m[0].length)
      const end = rest.indexOf('`')
      if (end !== -1 && !rest.slice(0, end).includes('${')) continue
      // `./dir/${x}.ts`: Vite's dynamic-import-vars turns it into a glob the graph holds.
      if (end !== -1 && /^\.\.?\//.test(rest)) continue
    }
    return 'a dynamic import with a computed target'
  }
  if (/new\s+URL\([^)]*import\.meta\.url/.test(text)) return 'an asset resolved with new URL(…, import.meta.url)'
  return null
}

/**
 * Why a unit spec's record cannot be a manifest, or null.
 * @param {{ modules?: string[] | null, reads?: string[], dirs?: string[], recursiveDirs?: string[], spawnRepo?: boolean, spawnTmp?: boolean }} dep
 */
export function unitGap(dep) {
  if (!Array.isArray(dep.modules)) return 'no module closure recorded'
  if (dep.spawnRepo) return 'it runs git in the repo (history is an input)'
  if (dep.spawnTmp) return 'it runs repo scripts (their imports are not recorded)'
  if ((dep.recursiveDirs ?? []).includes('')) return 'it lists the whole repo'
  return null
}

/**
 * Message keys a file names, as derive.mjs's messageKeyUsers sees them: a file that imports the
 * Paraglide messages and names the key as a whole word.
 * @param {string} text
 * @param {Set<string>} keys every message key
 */
export function messageKeysNamed(text, keys) {
  if (!text.includes('paraglide/messages')) return []
  const out = new Set()
  for (const w of text.match(/[A-Za-z_$][A-Za-z0-9_$]*/g) ?? []) if (keys.has(w)) out.add(w)
  return [...out].sort()
}

/**
 * Digest of the text of `keys` in every locale (and each locale's `$schema`).
 * @param {string[]} keys
 * @param {Record<string, Record<string, unknown>>} locales locale → parsed messages/<locale>.json
 */
export function messagesDigest(keys, locales) {
  const names = Object.keys(locales).sort()
  const rows = [JSON.stringify(names.map((l) => locales[l].$schema ?? null))]
  for (const k of [...keys].sort()) rows.push(JSON.stringify([k, names.map((l) => locales[l][k] ?? null)]))
  return sha(rows.join('\n'))
}

/**
 * Schema key: the sorted blob hashes of every migration that is not additive (names and numbers
 * ignored: a renumbered or additive migration changes nothing).
 * @param {{ hash: string, additive: boolean }[]} migrations
 */
export function schemaKey(migrations) {
  return sha(migrations.filter((m) => !m.additive).map((m) => m.hash).sort().join('\n'))
}

/**
 * package.json / package-lock.json without the root version (a release bump changes nothing).
 * @param {string} text
 */
export function withoutRootVersion(text) {
  const json = JSON.parse(text)
  delete json.version
  if (json.packages?.['']) delete json.packages[''].version
  return JSON.stringify(json)
}

/**
 * One digest over `path → hash` pairs (order-free).
 * @param {Iterable<[string, string]>} pairs
 */
export function digestPairs(pairs) {
  return sha([...pairs].map(([p, h]) => `${p}\0${h}`).sort().join('\n'))
}

/**
 * Hash of a directory listing (names only; recursive: relative paths).
 * @param {string[]} names
 */
export function listingHash(names) {
  return sha([...names].sort().join('\n'))
}

/**
 * @typedef {{ at: string, idx: number[], files: string, keys: string[], messages: string, db: boolean, schema: string | null, toolchain: string }} Manifest
 * @typedef {{ version: 1, suite: string, spec: string, paths: string[], manifests: Manifest[] }} SpecRecord
 * Paths are repo files, or `ls:<dir>` / `ls-r:<dir>` for a listing the spec read, or `find:<key>`
 * for an e2e discovery listing (E2E_DISCOVERY).
 */

/**
 * The manifest of one passing spec file.
 * @param {{ entries: string[], hashOf: (entry: string) => string, keys: string[], messagesDigest: string, db: boolean, schema: string | null, toolchain: string, at: string }} input
 */
export function buildManifest({ entries, hashOf, keys, messagesDigest: messages, db, schema, toolchain, at }) {
  const sorted = [...new Set(entries)].sort()
  return {
    entries: sorted,
    manifest: { at, files: digestPairs(sorted.map((e) => [e, hashOf(e)])), keys: [...keys].sort(), messages, db, schema: db ? schema : null, toolchain },
  }
}

/**
 * Adds a manifest (newest first), drops an identical older one, keeps `keep`, rebuilds the path table.
 * @param {SpecRecord | null} old
 * @param {{ suite: string, spec: string, entries: string[], manifest: Omit<Manifest, 'idx'> }} add
 * @param {number} [keep]
 * @returns {SpecRecord}
 */
export function addManifest(old, { suite, spec, entries, manifest }, keep = KEEP) {
  const prior = (old?.manifests ?? []).map((m) => ({ ...m, entries: m.idx.map((i) => old?.paths[i] ?? '') }))
  const same = (m) => m.files === manifest.files && m.messages === manifest.messages && m.schema === manifest.schema && m.toolchain === manifest.toolchain && m.entries.join('\n') === entries.join('\n')
  const list = [{ ...manifest, entries }, ...prior.filter((m) => !same(m))].slice(0, keep)
  const paths = [...new Set(list.flatMap((m) => m.entries))].sort()
  const index = new Map(paths.map((p, i) => [p, i]))
  return {
    version: 1,
    suite,
    spec,
    paths,
    manifests: list.map(({ entries: e, ...m }) => ({ ...m, idx: e.map((p) => /** @type {number} */ (index.get(p))) })),
  }
}

/**
 * The first manifest of `record` that matches the content now, or why none does.
 * @param {SpecRecord} record
 * @param {{ hashOf: (entry: string) => string, toolchain: string, schema: () => string, messages: (keys: string[]) => string }} now
 * @returns {{ match: Manifest } | { why: string }}
 */
export function matchManifest(record, now) {
  if (record.manifests.length === 0) return { why: 'no manifest' }
  /** @type {Record<string, number>} */
  const misses = {}
  for (const m of record.manifests) {
    let why = null
    if (m.toolchain !== now.toolchain) why = 'toolchain'
    else if (m.files !== digestPairs(m.idx.map((i) => [record.paths[i], now.hashOf(record.paths[i])]))) why = 'files'
    else if (m.messages !== now.messages(m.keys)) why = 'messages'
    else if (m.db && m.schema !== now.schema()) why = 'schema'
    if (!why) return { match: m }
    misses[why] = (misses[why] ?? 0) + 1
  }
  // The newest manifest's reason says most about what changed.
  const newest = Object.keys(misses)[0]
  return { why: `${newest} changed` }
}

// ---- git + file system ----------------------------------------------------------------------

const manifestDir = (suite) => path.join(cacheDir, 'manifests', suite)
const roots = [...new Set([root, fs.realpathSync(root)])]

function git(args, input) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, input })
}

/** Blob hashes of existing files (one batched `git hash-object`). @param {string[]} files */
function hashObjects(files) {
  /** @type {Map<string, string>} */
  const out = new Map()
  const present = files.filter((f) => {
    const p = path.join(root, f)
    return fs.existsSync(p) && fs.statSync(p).isFile()
  })
  for (const f of files) if (!present.includes(f)) out.set(f, ABSENT)
  if (present.length === 0) return out
  const hashes = git(['hash-object', '--stdin-paths'], `${present.join('\n')}\n`).trim().split('\n')
  if (hashes.length !== present.length) throw new Error(`test-cache › manifest: git hash-object returned ${hashes.length} hashes for ${present.length} files`)
  present.forEach((f, i) => out.set(f, hashes[i]))
  return out
}

/**
 * Content hashes of every tracked and untracked (not ignored) file now: the index's blob hash
 * where the file matches it, `git hash-object` for modified and untracked ones.
 * @returns {{ hashes: Map<string, string>, startedMs: number }}
 */
export function snapshot() {
  const startedMs = Date.now()
  /** @type {Map<string, string>} */
  const hashes = new Map()
  const dirty = new Set()
  for (const rec of git(['ls-files', '-s', '-z']).split('\0')) {
    if (!rec) continue
    const tab = rec.indexOf('\t')
    const [mode, hash, stage] = rec.slice(0, tab).split(' ')
    const file = rec.slice(tab + 1)
    if (mode === '160000') continue
    if (stage !== '0') dirty.add(file)
    else hashes.set(file, hash)
  }
  for (const f of git(['diff-files', '--name-only', '-z']).split('\0')) if (f) dirty.add(f)
  for (const f of git(['ls-files', '--others', '--exclude-standard', '-z']).split('\0')) if (f) dirty.add(f)
  for (const [f, h] of hashObjects([...dirty])) {
    if (h === ABSENT) hashes.delete(f)
    else hashes.set(f, h)
  }
  return { hashes, startedMs }
}

function walk(dir, rel, out) {
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    if (d.name === 'node_modules' || d.name === '.git') continue
    const r = rel ? `${rel}/${d.name}` : d.name
    out.push(r)
    if (d.isDirectory()) walk(path.join(dir, d.name), r, out)
  }
}

/**
 * Current hashes of manifest entries: snapshot first, `git hash-object` for ignored files,
 * `ls:`/`ls-r:` listings hashed from the file system, `find:` listings from the snapshot's file
 * list (E2E_DISCOVERY). With `sinceMs`, an entry the snapshot cannot vouch for
 * (ignored file, listing) that changed after it (mtime) comes back null: it may have changed
 * during the run.
 * @param {string[]} entries
 * @param {Map<string, string>} hashes snapshot().hashes
 * @param {number} [sinceMs]
 * @returns {Map<string, string | null>}
 */
export function hashEntries(entries, hashes, sinceMs) {
  /** @type {Map<string, string | null>} */
  const out = new Map()
  const rest = []
  for (const e of new Set(entries)) {
    const h = hashes.get(e)
    if (h) out.set(e, h)
    else if (e.startsWith('find:')) out.set(e, listingHash(discovered(e.slice(5), hashes.keys())))
    else if (e.startsWith('ls:') || e.startsWith('ls-r:')) {
      const recursive = e.startsWith('ls-r:')
      const dir = e.slice(recursive ? 5 : 3)
      const abs = path.join(root, dir)
      if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) {
        out.set(e, ABSENT)
        continue
      }
      const names = []
      if (recursive) walk(abs, '', names)
      else names.push(...fs.readdirSync(abs))
      if (sinceMs !== undefined) {
        const dirs = [abs, ...(recursive ? names.map((n) => path.join(abs, n)).filter((p) => fs.statSync(p).isDirectory()) : [])]
        if (dirs.some((d) => fs.statSync(d).mtimeMs > sinceMs)) {
          out.set(e, null)
          continue
        }
      }
      out.set(e, listingHash(names))
    } else rest.push(e)
  }
  for (const [f, h] of hashObjects(rest)) {
    if (sinceMs !== undefined && h !== ABSENT && fs.statSync(path.join(root, f)).mtimeMs > sinceMs) out.set(f, null)
    else out.set(f, h)
  }
  return out
}

const ENV_FILES = ['.env', '.env.local', '.env.test', '.env.test.local']
/** Toolchain files every suite (Vite / Svelte / TS) stands on. */
const TOOLCHAIN_COMMON = [
  /^vite\.config\.[cm]?[jt]s$/,
  /^svelte\.config\.[cm]?js$/,
  /^tsconfig(\..+)?\.json$/,
  /^\.npmrc$/,
  /^project\.inlang\/settings\.json$/,
  /^vendor\//,
]
const TOOLCHAIN_VITEST = [
  /^vitest(\.browser)?\.config\.[cm]?[jt]s$/,
  /^vitest\.global-[^/]+$/,
  /^scripts\/patch-vitest-browser-iframeid\.mjs$/,
]

/**
 * Is `file` part of the toolchain hash of `suite`? e2e: the common entries plus the e2e global
 * triggers (core.mjs E2E_EVERYWHERE: Playwright config, harness, data fixtures, mocks, the
 * e2e/migrate/ensure scripts, static/, app.html, service worker, hooks, .env*, gate scripts),
 * never scripts/test-cache/** (it changes what is selected, not what a test does).
 * @param {'unit'|'components'|'e2e'} suite
 * @param {string} file repo-relative
 */
export function inToolchain(suite, file) {
  if (TOOLCHAIN_COMMON.some((re) => re.test(file))) return true
  if (suite === 'e2e') return !file.startsWith('scripts/test-cache/') && E2E_EVERYWHERE.some((re) => re.test(file))
  return TOOLCHAIN_VITEST.some((re) => re.test(file)) || (suite === 'components' && file.startsWith('static/'))
}

/**
 * A file the e2e server may read from disk or send as is (SQL, JSON, templates under src/ or
 * modules/): coverage cannot see it, so every e2e closure holds all of them.
 * @param {string} file repo-relative
 */
export function diskReadRuntime(file) {
  return RUNTIME.test(file) && !RECORDABLE.test(file) && !NOT_RUNTIME.test(file)
}

/**
 * One hash over the toolchain: package.json + lockfile without the root version, the Vite /
 * Svelte / TS / Vitest configs and setup files, .npmrc, inlang settings, vendor/, the env files
 * Vite loads in test mode, the Node version; for components also static/ (served to the browser
 * by URL, outside the module graph); for e2e the e2e global triggers instead of the Vitest
 * files (inToolchain) and every root `.env*` on disk.
 * @param {'unit'|'components'|'e2e'} suite
 * @param {Map<string, string>} hashes snapshot().hashes
 */
export function toolchainDigest(suite, hashes) {
  /** @type {[string, string][]} */
  const pairs = [['node', `${process.version} ${process.platform} ${process.arch}`]]
  for (const f of ['package.json', 'package-lock.json']) {
    const p = path.join(root, f)
    pairs.push([f, fs.existsSync(p) ? sha(withoutRootVersion(fs.readFileSync(p, 'utf8'))) : ABSENT])
  }
  for (const [f, h] of hashes) if (inToolchain(suite, f)) pairs.push([f, h])
  const env = suite === 'e2e' ? [...new Set([...ENV_FILES, ...fs.readdirSync(root).filter((n) => /^\.env(\..+)?$/.test(n))])].filter((f) => !hashes.has(f)) : ENV_FILES
  for (const [f, h] of hashEntries(env, hashes)) if (suite !== 'e2e' || !hashes.has(f)) pairs.push([f, h ?? ABSENT])
  return digestPairs(pairs)
}

/** Parsed messages/<locale>.json, every locale. */
export function readLocales() {
  const dir = path.join(root, 'messages')
  /** @type {Record<string, Record<string, unknown>>} */
  const out = {}
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.json'))) out[f.slice(0, -5)] = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))
  return out
}

/** Schema key now; additivity is cached per blob hash (the tokenizer is the slow part). @param {Map<string, string>} hashes */
export function schemaKeyNow(hashes) {
  const cacheFile = path.join(cacheDir, 'manifests', 'additive.json')
  /** @type {Record<string, boolean>} */
  let known = {}
  if (fs.existsSync(cacheFile)) known = JSON.parse(fs.readFileSync(cacheFile, 'utf8'))
  let grew = false
  const migrations = []
  for (const [f, hash] of hashes) {
    if (!/^drizzle\/[^/]+\.sql$/.test(f)) continue
    if (!(hash in known)) {
      known[hash] = additiveMigration(fs.readFileSync(path.join(root, f), 'utf8')) === null
      grew = true
    }
    migrations.push({ hash, additive: known[hash] })
  }
  if (grew) writeJson(cacheFile, known)
  return schemaKey(migrations)
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, `${JSON.stringify(value)}\n`)
  fs.renameSync(tmp, file)
}

/** @returns {SpecRecord | null} */
function readRecord(suite, spec) {
  const file = path.join(manifestDir(suite), recordName(suite, spec))
  if (!fs.existsSync(file)) return null
  const rec = JSON.parse(fs.readFileSync(file, 'utf8'))
  if (rec.version !== 1 || rec.spec !== spec || rec.suite !== suite) throw new Error(`test-cache › manifest: ${file} is not the record of ${suite} ${spec}`)
  return rec
}

/**
 * The inputs at run start, shared by matching and recording: the snapshot, the toolchain (read
 * now), the schema key and the messages (read when first needed; recording checks that their
 * files did not change since the start).
 * @param {'unit'|'components'|'e2e'} suite
 */
export function startContext(suite) {
  const snap = snapshot()
  const toolchain = toolchainDigest(suite, snap.hashes)
  /** @type {{ schema?: string, locales?: Record<string, Record<string, unknown>> }} */
  const c = {}
  return {
    suite,
    snap,
    toolchain,
    schema: () => (c.schema ??= schemaKeyNow(snap.hashes)),
    locales: () => (c.locales ??= readLocales()),
  }
}
/** @typedef {ReturnType<typeof startContext>} StartContext */

/**
 * Spec files whose recorded passing manifest matches the content now.
 * @param {StartContext} ctx
 * @param {string[]} specs candidates
 * @returns {{ matched: Map<string, string>, misses: Record<string, number> }} spec → when its manifest was recorded
 */
export function matchManifests(ctx, specs) {
  const { suite, snap } = ctx
  const records = specs.map((s) => [s, readRecord(suite, s)]).filter(([, r]) => r)
  const extra = new Set()
  for (const [, r] of records) for (const p of r.paths) if (!snap.hashes.has(p)) extra.add(p)
  const extraHashes = hashEntries([...extra], snap.hashes)
  const msgCache = new Map()
  const now = {
    hashOf: (e) => snap.hashes.get(e) ?? extraHashes.get(e) ?? ABSENT,
    toolchain: ctx.toolchain,
    schema: ctx.schema,
    messages: (keys) => {
      const k = keys.join(',')
      if (!msgCache.has(k)) msgCache.set(k, messagesDigest(keys, ctx.locales()))
      return msgCache.get(k)
    },
  }
  /** @type {Map<string, string>} */
  const matched = new Map()
  /** @type {Record<string, number>} */
  const misses = { 'no manifest': specs.length - records.length }
  for (const [spec, r] of records) {
    const m = matchManifest(r, now)
    if ('match' in m) matched.set(spec, m.match.at)
    else misses[m.why] = (misses[m.why] ?? 0) + 1
  }
  return { matched, misses }
}

/**
 * Records a manifest for every passing spec file with a complete closure whose inputs did not
 * change during the run.
 * @param {StartContext} ctx
 * @param {{ spec: string, files: string[], packages: string[], listings: string[], db?: boolean }[]} closures
 * @returns {{ recorded: number, changed: string[] }}
 */
export function recordManifests(ctx, closures) {
  if (closures.length === 0) return { recorded: 0, changed: [] }
  const { suite, snap: start, toolchain } = ctx
  const end = snapshot()
  // The toolchain, messages and migrations as they were at the start must still hold at the end
  // (messages and the schema key are read from disk now).
  const shared = (f) => /^messages\/[^/]+\.json$/.test(f) || /^drizzle\/[^/]+\.sql$/.test(f)
  const sharedMoved = [...new Set([...start.hashes.keys(), ...end.hashes.keys()])].some((f) => shared(f) && start.hashes.get(f) !== end.hashes.get(f))
  if (sharedMoved || toolchainDigest(suite, end.hashes) !== toolchain) return { recorded: 0, changed: closures.map((c) => c.spec) }
  const cur = ctx
  const allKeys = new Set(Object.values(cur.locales()).flatMap((o) => Object.keys(o)).filter((k) => k !== '$schema'))
  const outside = new Set()
  for (const c of closures) for (const e of [...c.files, ...c.listings]) if (!start.hashes.has(e)) outside.add(e)
  const outsideHashes = hashEntries([...outside], end.hashes, start.startedMs)
  // A discovery listing must be the same at start and end: a file added during the run was not seen by it.
  /** @type {(e: string) => string | null} */
  const findHash = (e) => {
    const [a, b] = [hashEntries([e], start.hashes).get(e), hashEntries([e], end.hashes).get(e)]
    return a === b ? (a ?? null) : null
  }
  const at = new Date().toISOString()
  let recorded = 0
  const changed = []
  for (const c of closures) {
    const entries = [...new Set([...c.files.filter((f) => !coveredElsewhere(f)), ...c.listings])]
    /** @type {(e: string) => string | null} */
    const startHash = (e) => (e.startsWith('find:') ? findHash(e) : start.hashes.has(e) ? (end.hashes.get(e) === start.hashes.get(e) ? /** @type {string} */ (start.hashes.get(e)) : null) : (outsideHashes.get(e) ?? null))
    if (entries.some((e) => startHash(e) === null)) {
      changed.push(c.spec)
      continue
    }
    const keys = new Set()
    for (const f of c.files) {
      if (!/\.(svelte|[cm]?[jt]sx?)$/.test(f) || coveredElsewhere(f)) continue
      const p = path.join(root, f)
      // A directory can carry a source-like name (a package such as chart.js): only files have message keys.
      if (!fs.existsSync(p) || !fs.statSync(p).isFile()) continue
      for (const k of messageKeysNamed(fs.readFileSync(p, 'utf8'), allKeys)) keys.add(k)
    }
    const db = c.db ?? reachesDb(c.files, c.packages)
    const built = buildManifest({
      entries,
      hashOf: (e) => /** @type {string} */ (startHash(e)),
      keys: [...keys],
      messagesDigest: messagesDigest([...keys], cur.locales()),
      db,
      schema: db ? cur.schema() : null,
      toolchain,
      at,
    })
    const file = path.join(manifestDir(suite), recordName(suite, c.spec))
    writeJson(file, addManifest(readRecord(suite, c.spec), { suite, spec: c.spec, entries: built.entries, manifest: built.manifest }))
    recorded++
  }
  return { recorded, changed }
}

/**
 * A unit spec's closure from its vitest-record.ts entry (null when it cannot be a manifest).
 * @param {string} spec
 * @param {any} dep
 */
export function unitClosure(spec, dep) {
  if (unitGap(dep)) return null
  return {
    spec,
    files: [...new Set([spec, ...dep.modules, ...(dep.reads ?? [])])],
    packages: dep.packages ?? [],
    listings: [...(dep.dirs ?? []).map((d) => `ls:${d}`), ...(dep.recursiveDirs ?? []).map((d) => `ls-r:${d}`)],
  }
}

/**
 * A component spec's closure from the browser module graph (vitest-results.mjs), null when a
 * module in it has a graph gap (graphGap) or the graph was not recorded.
 * @param {string} spec
 * @param {string[] | null | undefined} files
 */
export function componentClosure(spec, files) {
  if (!Array.isArray(files)) return null
  for (const f of files) {
    if (!/\.(svelte|[cm]?[jt]sx?)$/.test(f) || coveredElsewhere(f)) continue
    const p = path.join(root, f)
    if (fs.existsSync(p) && graphGap(fs.readFileSync(p, 'utf8'))) return null
  }
  return { spec, files: [...new Set([spec, ...files])], packages: [], listings: [] }
}

/**
 * What the app finds by listing rather than importing, as `find:<key>` listing entries: the
 * sorted repo paths (snapshot: tracked + untracked, not ignored) a discovery would see. A new
 * file there can change what the app serves without being in any recorded closure; a new file
 * anywhere else cannot. Each entry mirrors the code that does the discovery (file:line), so a
 * reader can check the table is complete. Searched 2026-12-09: svelte.config.js, vite.config.ts,
 * every `import.meta.glob` and every `readdir`/`readdirSync`/glob call in src/, modules/
 * (specs and e2e files excluded).
 *
 * Not here, on purpose:
 * - contracts/sdk/official/office/pdf/pdfjs.ts globs `/node_modules/pdfjs-dist/…`: node_modules is not in the
 *   snapshot; the lockfile (toolchain) pins it.
 * - src/lib/kernel/route-scan.ts:262/285/298, src/lib/i18n/translated-scope.ts:58,
 *   src/lib/kernel/module-host/testing/hello.ts:29, modules/module-hub/test-fixtures.ts:26,
 *   modules/brand/corpus/build.ts:63/103, modules/brand/corpus/ingest-tier1.mjs:85/106: only specs
 *   and build scripts call them, never the server.
 * - src/lib/module-host/store.ts:76, download.ts:126, src/lib/server/drive-files/storage.ts:203,
 *   src/lib/server/github/token.ts:950, modules/drive/upload-sessions.ts:277: runtime state
 *   directories ($EE_STATE_DIR, uploads, release source), not repo folders.
 * @type {Record<string, { why: string, test: (file: string) => boolean }>}
 */
export const E2E_DISCOVERY = {
  // SvelteKit's router (@sveltejs/kit, svelte.config.js has no kit.files override): every `+*`
  // file under src/routes with its directory path (groups, params, rest segments).
  routes: { why: 'SvelteKit route files', test: (f) => f.startsWith('src/routes/') && f.slice(f.lastIndexOf('/') + 1).startsWith('+') },
  // SvelteKit param matchers (default kit.files.params = src/params); the whole folder.
  params: { why: 'SvelteKit param matchers', test: (f) => f.startsWith('src/params/') },
  // modules/brand/corpus/runtime.ts:18 './index.json', :20 './items/*.json'.
  brandCorpus: { why: 'import.meta.glob in modules/brand/corpus/runtime.ts', test: (f) => f === 'modules/brand/corpus/index.json' || /^modules\/brand\/corpus\/items\/[^/]+\.json$/.test(f) },
  // modules/brand/taxonomy/load-index.ts:16 './picker-index.json', :17 './test-fixtures/picker-fixture.json'.
  brandTaxonomy: { why: 'import.meta.glob in modules/brand/taxonomy/load-index.ts', test: (f) => f === 'modules/brand/taxonomy/picker-index.json' || f === 'modules/brand/taxonomy/test-fixtures/picker-fixture.json' },
  // src/lib/module-host/source.ts:31 lists modules/ and keeps ids with a release.json (then needs
  // official.ts). Over-approximated: both files of every module folder.
  officialSources: { why: 'readdirSync(modules) in src/lib/module-host/source.ts', test: (f) => /^modules\/[^/]+\/(release\.json|official\.ts)$/.test(f) },
  // vite.config.ts:42 optimizeDeps.include = officePrebundle(src/lib/office): scripts/office-prebundle.mjs:47
  // walks it (skips test-utils/), keeps .ts/.svelte that are not .spec/.test.ts or .d.ts.
  officePrebundle: {
    why: 'vite.config.ts officePrebundle walk of src/lib/office',
    test: (f) => f.startsWith('src/lib/office/') && !f.includes('/test-utils/') && /\.(ts|svelte)$/.test(f) && !/\.(spec|test)\.ts$/.test(f) && !f.endsWith('.d.ts'),
  },
  // src/lib/module-host/boot.ts:223 lists modules-dist/ (ignored, built for e2e by
  // scripts/e2e-hello-module.sh from this fixture): the whole fixture folder.
  helloFixture: { why: 'modules-dist built from the hello fixture, listed by src/lib/module-host/boot.ts', test: (f) => f.startsWith('contracts/fixtures/official-modules/hello/') },
}

/**
 * The paths of `files` a discovery sees, sorted.
 * @param {string} key E2E_DISCOVERY key
 * @param {Iterable<string>} files repo paths
 */
export function discovered(key, files) {
  const d = E2E_DISCOVERY[key]
  if (!d) throw new Error(`no e2e discovery "${key}" (known: ${Object.keys(E2E_DISCOVERY).join(', ')})`)
  return [...files].filter((f) => d.test(f)).sort()
}

/** Listings every e2e closure holds: what the app discovers by listing (E2E_DISCOVERY). */
export const E2E_LISTINGS = Object.keys(E2E_DISCOVERY).map((k) => `find:${k}`)

/**
 * Why an e2e file's recorded run cannot be a manifest, or null.
 * @param {{ takes: number, startup: string[] | null }} rec
 */
export function e2eGap({ takes, startup }) {
  if (!startup) return 'no startup record'
  if (takes === 0) return 'no coverage take recorded for it'
  return null
}

/**
 * An e2e file's closure: itself, what its tests ran (server coverage + browser requests, every
 * take of the file), what its test process imports (e2eTestDeps), the startup set, every
 * runtime file coverage cannot see (diskReadRuntime) and the discovery listings (E2E_LISTINGS). Always
 * stands on the schema. Null when the record is incomplete (e2eGap).
 * @param {string} spec
 * @param {{ takes: number, files: string[], testDeps: string[], startup: string[] | null, diskRead: string[] }} rec
 */
export function e2eClosure(spec, rec) {
  if (e2eGap(rec)) return null
  return {
    spec,
    files: [...new Set([spec, ...rec.files, ...rec.testDeps, ...(rec.startup ?? []), ...rec.diskRead])].sort(),
    packages: [],
    listings: E2E_LISTINGS,
    db: true,
  }
}

export { roots as manifestRoots }
