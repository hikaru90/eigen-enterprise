/**
 * The build mode (plan/gate-e2e-built-server.md §1): EE_BUILD_MODE unset → the production build
 * into build/; 'e2e' → the e2e harness build into .e2e-build/. Any other value is a mistake: throw.
 * Shared by vite.config.ts (define) and svelte.config.js (adapter out) so the two cannot disagree.
 */
export const E2E_HARNESS_SENTINEL = 'ee-e2e-harness-build'

/** @returns {boolean} true for the e2e harness build */
export function e2eBuildMode(value = process.env.EE_BUILD_MODE) {
  if (value === undefined) return false
  if (value === 'e2e') return true
  throw new Error(`EE_BUILD_MODE must be unset or 'e2e', got '${value}'`)
}
