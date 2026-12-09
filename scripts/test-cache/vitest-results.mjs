// Test cache (scripts/test-cache/README.md): a Vitest reporter vitest.mjs adds next to the
// reporters the gate asks for. It writes each spec file's outcome to EE_TEST_CACHE_RESULTS so a
// run records every spec file that passed, even when others failed. Fails loud without the path.
// In browser mode it also writes each spec file's module closure (content manifests): the browser
// Vite server's module graph walked from the spec over `importedModules`, which holds static and
// literal dynamic imports (and the globs Vite expands). An over-approximation: every module the
// spec can import, whether this run fetched it or not.
import fs from 'node:fs'
import path from 'node:path'

export default class TestCacheResults {
  /** @type {any} */
  vitest = null

  /** @param {any} vitest */
  onInit(vitest) {
    this.vitest = vitest
  }

  /** @param {readonly any[]} testModules @param {readonly unknown[]} unhandledErrors */
  onTestRunEnd(testModules, unhandledErrors) {
    const out = process.env.EE_TEST_CACHE_RESULTS
    if (!out) throw new Error('scripts/test-cache/vitest-results.mjs: EE_TEST_CACHE_RESULTS is not set (run through scripts/test-cache/vitest.mjs)')
    const root = process.cwd()
    const modules = testModules.map((m) => ({ file: path.relative(root, m.moduleId), state: m.state() }))
    fs.writeFileSync(out, JSON.stringify({ modules, errors: unhandledErrors.length, closures: this.browserClosures(testModules, root) }))
  }

  /**
   * Spec file → repo files its browser module graph reaches; null for a spec whose graph is not
   * there. Nothing for node projects (vitest-record.ts records those inside the worker).
   * @param {readonly any[]} testModules
   * @param {string} root
   * @returns {Record<string, string[] | null>}
   */
  browserClosures(testModules, root) {
    /** @type {Record<string, string[] | null>} */
    const out = {}
    const roots = [...new Set([root, fs.realpathSync(root)])]
    for (const m of testModules) {
      const graph = m.project?.browser?.vite?.environments?.client?.moduleGraph
      if (!m.project?.browser) continue
      const spec = path.relative(root, m.moduleId)
      const start = graph?.getModulesByFile?.(m.moduleId)
      if (!start || start.size === 0) {
        out[spec] = null
        continue
      }
      const seen = new Set()
      const files = new Set()
      const queue = [...start]
      while (queue.length > 0) {
        const node = queue.pop()
        if (seen.has(node)) continue
        seen.add(node)
        const file = node.file ?? null
        if (file && !file.includes('/node_modules/')) {
          const r = roots.find((x) => file.startsWith(`${x}/`))
          if (r) files.add(file.slice(r.length + 1))
        }
        for (const next of node.importedModules ?? []) queue.push(next)
      }
      out[spec] = [...files].sort()
    }
    return out
  }
}
