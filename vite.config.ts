import { realpathSync } from 'node:fs'
import path from 'node:path'
import { paraglideVitePlugin } from '@inlang/paraglide-js'
import { sveltekit } from '@sveltejs/kit/vite'
import tailwindcss from '@tailwindcss/vite'
import { searchForWorkspaceRoot } from 'vite'
import { defineConfig } from 'vitest/config'
import { E2E_HARNESS_SENTINEL, e2eBuildMode } from './scripts/build-mode.mjs'
import { officePrebundle } from './scripts/office-prebundle.mjs'
import buildGraph from './scripts/test-cache/build-graph.mjs'
import { e2eDeps } from './scripts/test-cache/vite-e2e-deps.mjs'

/** The e2e harness build (EE_BUILD_MODE=e2e, plan/gate-e2e-built-server.md §1); throws on any other value. */
const e2eBuild = e2eBuildMode()

/** Watch / file-scoped re-runs only instrument a subset; thresholds would false-fail. */
const enforceCoverageThresholds = process.env.CI === 'true' || process.argv.includes('run')

/**
 * Directories Vite's server (vitest browser) may serve over /@fs/. A git worktree symlinks
 * node_modules to the main checkout; without the real path in the allowlist,
 * Vite's strict filesystem 403s the SvelteKit client runtime and no page
 * hydrates (browser e2e from a worktree is dead). Dev-only; no effect on the
 * build or on vitest.
 */
function devFsAllow(): string[] {
  // No install, no dev server — fail loud instead of silently 403ing /@fs/.
  return [searchForWorkspaceRoot(process.cwd()), realpathSync(path.resolve('node_modules'))]
}

export default defineConfig({
  define: {
    __EE_E2E_HARNESS__: JSON.stringify(e2eBuild),
    // Only in the e2e build: release.sh refuses any build/ that contains it.
    __EE_E2E_HARNESS_SENTINEL__: JSON.stringify(e2eBuild ? E2E_HARNESS_SENTINEL : ''),
  },
  // Each Vite process (build, vitest browser) owns its optimizer files: two
  // processes rewriting them can mix two Svelte runtimes and crash hydration.
  // Checkout-local too: worktrees may share a node_modules symlink.
  cacheDir: path.resolve('.svelte-kit/cache/vite', String(process.pid)),
  server: {
    fs: { allow: devFsAllow() },
    // Agent worktrees live under .claude/worktrees (one full checkout each): edits there
    // must not reload this checkout's e2e harness mid-run.
    watch: { ignored: ['**/.claude/**'] },
  },
  optimizeDeps: {
    // The SDK's office model (contracts/sdk/official/office) loads lazily, so everything only it
    // imports is discovered at click time; each late find reloads the page mid-interaction
    // (dev-only). The list is derived from its imports so it cannot fall behind
    // (scripts/office-prebundle.mjs). Drive's office editors ship prebuilt in Drive's bundle
    // (hikaru90/ee-mod-drive, modules.lock.json): this Vite never compiles them.
    include: officePrebundle(path.resolve(import.meta.dirname, 'contracts/sdk/official/office')),
  },
  build: {
    // Hidden maps: uploaded to PostHog for error tracking, not served to browsers.
    // The e2e build: full maps and unminified client so coverage records map back to source.
    sourcemap: e2eBuild ? true : 'hidden',
    ...(e2eBuild ? { minify: false } : {}),
    rollupOptions: {
      onwarn(warning, warn) {
        if (
          warning.code === 'CIRCULAR_DEPENDENCY' &&
          /node_modules\/(drizzle-orm|kysely|zod|@better-auth)\b/.test(warning.message)
        ) {
          return
        }
        warn(warning)
      },
    },
  },
  plugins: [
    tailwindcss(),
    sveltekit(),
    paraglideVitePlugin({ project: './project.inlang', outdir: './src/lib/paraglide' }),
    // Test cache: on only in a recording e2e harness (EE_E2E_DEPS=1).
    e2eDeps(),
    // The e2e build records its import graph (stream I2).
    ...(e2eBuild ? [buildGraph()] : []),
    // The served harness (e2e): Node closes an idle keep-alive connection after 5 s, and a
    // Playwright request sent on it at that moment dies with ECONNRESET (a POST is never
    // retried — email-platform, email-inbox-compose). Keep idle connections for the run.
    {
      name: 'ee-harness-keep-alive',
      configureServer(server) {
        const http = server.httpServer
        if (!http || !('keepAliveTimeout' in http)) return
        http.keepAliveTimeout = 10 * 60_000
        http.headersTimeout = 10 * 60_000 + 1_000
      },
    },
  ],
  test: {
    expect: { requireAssertions: true },
    environment: 'node',
    include: ['src/**/*.{test,spec}.{js,ts}', 'evals/harness/**/*.{test,spec}.{js,ts}'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'json-summary', 'lcov'],
      include: ['src/**/*.{ts,svelte}'],
      exclude: [
        'src/lib/paraglide/**',
        // Moved from modules/ (wave 3c), which coverage never counted: keep the baseline as it was.
        'src/lib/core-modules/**',
        'src/lib/components/ui/**/index.ts',
        'src/lib/components/**/*.svelte',
        'src/app.d.ts',
        'src/hooks.ts',
        'src/hooks.server.ts',
        'src/lib/index.ts',
        'src/lib/utils.ts',
        'src/lib/eval/**',
        'src/lib/push/client.ts',
        'src/lib/capture/queue/**',
        'src/lib/stores/**',
        'src/lib/server/db/auth.schema.ts',
        'src/lib/server/db/brain.schema.ts',
        'src/lib/server/consolidation/**',
        'src/lib/server/ontology/**',
        'src/lib/server/ontology-db/**',
        'src/lib/server/api-keys/**',
        'src/lib/server/graph/**',
        'src/lib/server/llm/embedding-compress/index.ts',
        'src/lib/server/llm/embedding-compress/types.ts',
        'src/lib/server/llm/embedding-compress/tokenize.ts',
        'src/lib/server/llm/types.ts',
        'src/lib/vitest-examples/**',
        'src/routes/**/+page.server.ts',
        'src/routes/**/*.svelte',
        'src/routes/+layout.server.ts',
        'src/routes/demo/**',
        'src/routes/e2e/**',
        'src/routes/api/e2e/**',
        'src/routes/api/eval/**',
        'src/routes/api/admin/**',
        'src/routes/api/keys/**',
        'src/routes/api/chat/sessions/**',
        'src/routes/graph/**',
        '**/*.e2e.ts',
        '**/*.config.*',
      ],
      ...(enforceCoverageThresholds
        ? {
            thresholds: {
              // Product target remains 95%.
              // These floors are ratcheted to current measured coverage so
              // `npm run test:coverage` fails on regressions; raise toward 95% as
              // more critical-path specs land, then make CI coverage merge-blocking.
              'src/lib/server/{capture,retrieval,llm,pricing,validation,observability,memory,ingest,activity}/**':
                {
                  lines: 86,
                  branches: 75,
                  functions: 87,
                  statements: 85,
                },
              'src/lib/server/db/**': {
                lines: 80,
                branches: 74,
                functions: 80,
                statements: 80,
              },
              'src/lib/server/auth.ts': {
                lines: 80,
                branches: 78,
                functions: 80,
                statements: 80,
              },
              'src/lib/server/auth-form-errors.ts': {
                lines: 80,
                branches: 80,
                functions: 80,
                statements: 80,
              },
              'src/routes/**/+server.ts': {
                lines: 80,
                branches: 65,
                functions: 76,
                statements: 80,
              },
            },
          }
        : {}),
    },
  },
})
