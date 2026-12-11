// The module's tests run with no core checkout: no `$lib` alias exists here, so a test that still
// reaches the core fails to resolve instead of passing against a stale copy. Core behaviour comes from
// the vendored test kernel (vendor/eigen-sdk/test-kernel.ts).
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['**/*.spec.ts'],
    exclude: ['node_modules/**', 'vendor/**', 'dist/**', '.core/**'],
    environment: 'node',
  },
})
