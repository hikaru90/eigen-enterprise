// Test cache (scripts/test-cache/README.md): a Vitest reporter vitest.mjs adds next to the
// reporters the gate asks for. It writes each spec file's outcome to EE_TEST_CACHE_RESULTS so a
// run records every spec file that passed, even when others failed. Fails loud without the path.
import fs from 'node:fs'
import path from 'node:path'

export default class TestCacheResults {
  /** @param {readonly any[]} testModules @param {readonly unknown[]} unhandledErrors */
  onTestRunEnd(testModules, unhandledErrors) {
    const out = process.env.EE_TEST_CACHE_RESULTS
    if (!out) throw new Error('scripts/test-cache/vitest-results.mjs: EE_TEST_CACHE_RESULTS is not set (run through scripts/test-cache/vitest.mjs)')
    const root = process.cwd()
    const modules = testModules.map((m) => ({ file: path.relative(root, m.moduleId), state: m.state() }))
    fs.writeFileSync(out, JSON.stringify({ modules, errors: unhandledErrors.length }))
  }
}
