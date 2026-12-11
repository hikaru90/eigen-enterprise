// The module's tests run with no core checkout: no `$lib` alias exists here, so a test that still
// reaches the core fails to resolve instead of passing against a stale copy. Core behaviour comes from
// the vendored test kernel (eigen-sdk/official/test-kernel).
// `eigen-sdk/*` is the SDK's one specifier: vendor/eigen-sdk/ here (tsconfig.json paths say the same),
// contracts/sdk/ in the core.
import path from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: [{ find: /^eigen-sdk(?=\/|$)/, replacement: path.join(import.meta.dirname, 'vendor/eigen-sdk') }],
  },
  test: {
    include: ['**/*.spec.ts'],
    exclude: ['node_modules/**', 'vendor/**', 'dist/**', '.core/**'],
    environment: 'node',
  },
})
