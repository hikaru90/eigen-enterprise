import { dev } from '$app/environment'

/**
 * The e2e harness routes and recorders are live in `vite dev` and in the e2e harness build
 * (EE_BUILD_MODE=e2e, plan/gate-e2e-built-server.md §1). A compile-time constant: in a
 * production build it is `false` and the harness code is tree-shaken out.
 */
export const e2eHarness: boolean = dev || __EE_E2E_HARNESS__

/** Only in the e2e harness build; written into the server output so release.sh can refuse it. */
export const E2E_HARNESS_SENTINEL: string = __EE_E2E_HARNESS_SENTINEL__
