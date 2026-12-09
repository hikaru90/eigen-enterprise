/**
 * The runtime double key (plan/gate-e2e-built-server.md §1): an e2e harness build refuses to
 * start unless EE_E2E_HARNESS_RUN=1 (set only by playwright.config.ts). A copied e2e build
 * will not serve. Not checked in `vite dev` or in a production build.
 */
export function assertHarnessRunAllowed(harnessBuild: boolean, env: Record<string, string | undefined>, sentinel: string): void {
  if (!harnessBuild) return
  if (env.EE_E2E_HARNESS_RUN !== '1') {
    throw new Error(
      `${sentinel}: this server is an e2e harness build (EE_BUILD_MODE=e2e) and only runs under the e2e harness; set EE_E2E_HARNESS_RUN=1 (playwright.config.ts does). Never deploy it.`,
    )
  }
}
