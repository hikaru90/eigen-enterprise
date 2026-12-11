import adapter from '@sveltejs/adapter-node'
import { mdsvex } from 'mdsvex'
import { e2eBuildMode } from './scripts/build-mode.mjs'

/** @type {import('@sveltejs/kit').Config} */
const config = {
  compilerOptions: {
    // Force runes mode for the project, except for libraries. Can be removed in svelte 6.
    runes: ({ filename }) => (filename.split(/[/\\]/).includes('node_modules') ? undefined : true),
  },
  kit: {
    serviceWorker: {
      register: false,
    },
    // The e2e harness build (EE_BUILD_MODE=e2e) never writes build/, so release.sh cannot package it.
    adapter: adapter({ out: e2eBuildMode() ? '.e2e-build' : 'build' }),
    // Each release is its own build (name: build time). Tabs poll
    // /_app/version.json so `updated.current` flips after an install and the
    // root layout turns the next navigation into a full page load (bug 593f7e08).
    version: { pollInterval: 60_000 },
    // The cross-site form check runs in src/hooks.server.ts (handleCsrf) — the
    // same rule, plus the one exemption Amazon SNS needs (src/lib/server/csrf.ts).
    csrf: { trustedOrigins: ['*'] },
    paths: {
      relative: false,
    },
    // The SDK's one specifier (plan/phase-module-repos.md R1): modules import `eigen-sdk/official`,
    // `eigen-sdk/official/test-kernel`. In the core it is contracts/sdk; in a module repo the
    // vendored copy (templates/module-repo: tsconfig paths, vitest alias; the module build resolves it
    // per module dir, scripts/module-build/rules.mjs sdkRoot). Feeds tsconfig paths and the Vite alias.
    alias: {
      'eigen-sdk': 'contracts/sdk',
      'eigen-sdk/*': 'contracts/sdk/*',
    },
    typescript: {
      config: (config) => ({
        ...config,
        // modules/** is part of the app program: brand UI assets (e.g.
        // modules/brand/water-flow.svelte) are imported by routes and must be
        // visible to svelte-check and eslint's projectService.
        include: [
          ...config.include,
          '../drizzle.config.ts',
          '../modules/**/*.ts',
          '../modules/**/*.svelte',
          // contracts/** (plan/phase-upgrades.md U1): the core-api lock tooling and the generated SDK.
          '../contracts/**/*.ts',
          '../contracts/**/*.svelte',
        ],
      }),
    },
  },
  preprocess: [mdsvex({ extensions: ['.svx', '.md'] })],
  extensions: ['.svelte', '.svx', '.md'],
}

export default config
