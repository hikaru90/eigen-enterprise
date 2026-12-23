/**
 * The e2e harness server keeps idle connections open for longer than any journey pauses.
 * Node closes them after 5 s (+1 s buffer), and Playwright's request client reuses them: a
 * request sent at that very moment dies with ECONNRESET (v0.6.19 gate, drive-editors).
 * Only the harness runs a Vite server; the app itself runs behind Caddy and is not touched.
 */
export const E2E_KEEP_ALIVE_MS = 10 * 60_000

/** @returns {import('vite').Plugin} */
export function e2eKeepAlive() {
  return {
    name: 'ee-e2e-keep-alive',
    apply: 'serve',
    configureServer(server) {
      // Middleware mode has no server of its own.
      if (server.httpServer && 'keepAliveTimeout' in server.httpServer) server.httpServer.keepAliveTimeout = E2E_KEEP_ALIVE_MS
    },
  }
}
