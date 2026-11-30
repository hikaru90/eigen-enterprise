// Vitest VCS provider for the test cache (`vitest list --changed … --experimental.vcsProvider`):
// answers with the change list vitest.mjs already computed (EE_TEST_CACHE_CHANGED, a JSON array
// of repo-relative paths) instead of Vitest's own `git diff`. That list leaves out a release
// bump of package.json / package-lock.json (core.mjs isVersionBump), which Vitest's default
// forceRerunTriggers would otherwise turn into "every spec". Fails loud when the list is missing.
import fs from 'node:fs'

export default {
  async findChangedFiles() {
    const file = process.env.EE_TEST_CACHE_CHANGED
    if (!file) throw new Error('scripts/test-cache/vcs-provider.mjs: EE_TEST_CACHE_CHANGED is not set (run through scripts/test-cache/vitest.mjs)')
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  },
}
