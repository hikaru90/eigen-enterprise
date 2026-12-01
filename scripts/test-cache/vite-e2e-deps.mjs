// Test cache for browser e2e (scripts/test-cache/README.md): a Vite dev-server plugin, on only
// when the e2e harness records (EE_E2E_DEPS=1). It answers, between tests, which repo files
// the last test ran:
//   - on the server: V8 precise coverage of the dev server's own process (every module Vite
//     loads for SSR carries `//# sourceURL=<file>`), so a file counts when its code executed;
//   - in the browser: the source modules the page requested (each test gets a fresh browser
//     context, so it requests every module it uses).
// and, per file, the original lines that executed inside functions (block coverage mapped back
// through each module's inline source map, coverage-lines.mjs).
// POST /__e2e-deps/take    → { files, inner, lines } since the previous take (inner: their own
//                            code ran; lines: file → executed line ranges)
// GET  /__e2e-deps/graph   → { importers, inner, seen, fnLines, noMap } for the whole run
//                            (fnLines: file → lines inside any function; noMap: files whose
//                            code ran without a source map, so they have no line data)
import fs from 'node:fs'
import { Session } from 'node:inspector/promises'
import path from 'node:path'
import { inlineSourceMap, prepareScript, scriptLines } from './coverage-lines.mjs'
import { mergeRanges } from './lines.mjs'

const SKIP = /(^|\/)(node_modules|\.svelte-kit|\.git)(\/|$)/

/** @returns {import('vite').Plugin | null} */
export function e2eDeps() {
  if (process.env.EE_E2E_DEPS !== '1') return null
  const root = fs.realpathSync(process.cwd())
  /** client URLs requested since the last take */
  let requested = new Set()
  /** files with a non-module-level function that ran, and every file seen, over the whole run */
  const inner = new Set()
  const seen = new Set()
  /** @type {Session} */
  let session
  /** @type {import('vite').ViteDevServer} */
  let server

  /** @param {string} abs */
  const relFile = (abs) => {
    const clean = abs.split('?')[0].replace(/^file:\/\//, '')
    if (!clean.startsWith(`${root}/`)) return null
    const r = clean.slice(root.length + 1)
    return SKIP.test(r) ? null : r
  }
  /** @param {string} url */
  const fromUrl = (url) => {
    const u = decodeURIComponent(url.split('?')[0])
    if (u.startsWith('/@fs/')) return relFile(u.slice(4))
    if (u.startsWith('/@') || u.startsWith('/__')) return null
    const r = relFile(path.join(root, u))
    return r && fs.existsSync(path.join(root, r)) && fs.statSync(path.join(root, r)).isFile() ? r : null
  }

  /** scriptId → source, fetched once per script that ran */
  const sources = new Map()
  /** scriptId → its mapping points into the repo (null: no inline source map) */
  const prepared = new Map()
  /** file → lines inside any function, over the whole run */
  const fnLines = new Map()
  /** files whose code ran without a source map */
  const noMap = new Set()
  /** scripts whose function lines were read */
  const fnSeen = new Set()

  /** @param {string} scriptId */
  async function sourceOf(scriptId) {
    if (!sources.has(scriptId)) {
      const { scriptSource } = await session.post('Debugger.getScriptSource', { scriptId })
      sources.set(scriptId, scriptSource)
    }
    return sources.get(scriptId)
  }

  /**
   * @param {string} scriptId
   * @param {string} file the module's repo path
   */
  async function preparedOf(scriptId, file) {
    if (!prepared.has(scriptId)) {
      const source = await sourceOf(scriptId)
      const map = inlineSourceMap(source)
      prepared.set(
        scriptId,
        map && prepareScript({ source, map, mapUrl: `file://${path.join(root, file)}`, toRepoFile: relFile }),
      )
    }
    return prepared.get(scriptId)
  }

  /**
   * Did the module's own code run, beyond loading? Not counted: the module body and Vite's
   * wrapper around it (they span the whole script), and the export getters Vite's SSR
   * transform writes (`() => { try { return x } catch {} }`): those run whenever an importer
   * reads the binding, which makes the file count for that test, but they are not its code.
   * The span decides, not "contains every other function": after a take V8 lists only the
   * functions that ran since, and a lone function would pass that test.
   * @param {string} src
   * @param {{ ranges: { startOffset: number, endOffset: number, count: number }[] }[]} ran
   */
  function ranOwnCode(src, ran) {
    return ran.some((f) => {
      const r = f.ranges[0]
      const outer = r.startOffset <= 1 && r.endOffset >= src.length - 1
      return !outer && !src.startsWith('() => { try { return ', r.startOffset)
    })
  }

  async function take() {
    const files = new Set()
    const ranInner = new Set()
    /** @type {Map<string, [number, number][]>} */
    const lines = new Map()
    const { result } = await session.post('Profiler.takePreciseCoverage')
    for (const sc of result) {
      const file = sc.url && !sc.url.startsWith('node:') ? relFile(sc.url) : null
      if (!file) continue
      const ran = sc.functions.filter((f) => f.ranges[0].count > 0)
      if (ran.length === 0) continue
      files.add(file)
      seen.add(file)
      const own = ranOwnCode(await sourceOf(sc.scriptId), ran)
      if (own) {
        inner.add(file)
        ranInner.add(file)
      }
      // Lines to read only when its own code ran, or on first sight (the first take after a
      // module loads lists all its functions: that is where fnLines come from).
      if (!own && fnSeen.has(sc.scriptId)) continue
      fnSeen.add(sc.scriptId)
      const p = await preparedOf(sc.scriptId, file)
      if (!p) {
        noMap.add(file)
        continue
      }
      const out = scriptLines(p, sc.functions)
      for (const [f, r] of Object.entries(out.ran)) lines.set(f, mergeRanges([...(lines.get(f) ?? []), ...r]))
      for (const [f, r] of Object.entries(out.fn)) fnLines.set(f, mergeRanges([...(fnLines.get(f) ?? []), ...r]))
    }
    for (const url of requested) {
      const r = fromUrl(url)
      if (r) {
        files.add(r)
        seen.add(r)
      }
    }
    requested = new Set()
    return {
      files: [...files].sort(),
      inner: [...ranInner].sort(),
      lines: Object.fromEntries([...lines].sort(([a], [b]) => a.localeCompare(b))),
    }
  }

  function graph() {
    /** @type {Record<string, Set<string>>} */
    const importers = {}
    for (const env of Object.values(server.environments)) {
      for (const mod of env.moduleGraph.idToModuleMap.values()) {
        const file = mod.file && relFile(mod.file)
        if (!file) continue
        for (const imp of mod.importers) {
          const by = imp.file && relFile(imp.file)
          if (by && by !== file) (importers[file] ??= new Set()).add(by)
        }
      }
    }
    return {
      importers: Object.fromEntries(Object.entries(importers).map(([k, v]) => [k, [...v].sort()])),
      inner: [...inner].sort(),
      seen: [...seen].sort(),
      fnLines: Object.fromEntries([...fnLines].sort(([a], [b]) => a.localeCompare(b))),
      noMap: [...noMap].sort(),
    }
  }

  return {
    name: 'ee-e2e-deps',
    apply: 'serve',
    async configureServer(s) {
      server = s
      session = new Session()
      session.connect()
      // The debugger domain only serves script sources (export getters are told apart by text,
      // inline source maps map coverage back to original lines).
      await session.post('Debugger.enable')
      await session.post('Profiler.enable')
      await session.post('Profiler.startPreciseCoverage', { callCount: false, detailed: false })
      s.middlewares.use((req, res, next) => {
        const url = req.url ?? ''
        if (url === '/__e2e-deps/take' && req.method === 'POST') {
          take().then(
            (taken) => {
              res.setHeader('content-type', 'application/json')
              res.end(JSON.stringify(taken))
            },
            (err) => {
              res.statusCode = 500
              res.end(String(err))
            },
          )
          return
        }
        if (url === '/__e2e-deps/graph') {
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify(graph()))
          return
        }
        requested.add(url)
        next()
      })
    },
  }
}
