/**
 * Web sockets reach the app here (src/lib/server/live/socket.ts): SvelteKit answers requests only, so
 * the process that owns the HTTP server hands it the upgrades of LIVE_PATH ($lib/live/wire.ts).
 */
const LIVE_PATH = '/api/live'
const HANDLER = Symbol.for('eigenenterprise.live.upgrade')

/** @param {import('node:http').IncomingMessage} req */
const isLive = (req) => (req.url ?? '').split('?', 1)[0] === LIVE_PATH

/** @param {import('node:http').IncomingMessage} req @param {import('node:stream').Duplex} socket @param {Buffer} head */
function answer(req, socket, head) {
  const handler = Reflect.get(globalThis, HANDLER)
  if (handler) return handler(req, socket, head)
  // The app is still starting: the tab tries again.
  socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
}

/** @param {import('node:http').Server} server The app's own server: the live channel is its only upgrade. */
export function serveLiveUpgrades(server) {
  server.on('upgrade', (req, socket, head) => {
    if (isLive(req)) return answer(req, socket, head)
    socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
  })
}

/** The e2e harness runs Vite's server, which has upgrades of its own. @returns {import('vite').Plugin} */
export function liveUpgrades() {
  return {
    name: 'ee-live-upgrades',
    apply: 'serve',
    configureServer(server) {
      server.httpServer?.on('upgrade', (req, socket, head) => {
        if (isLive(req)) answer(req, socket, head)
      })
    },
  }
}
