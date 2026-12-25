import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import type { LiveHub } from './hub'
import { WebSocketServer, type WebSocket } from 'ws'
import { LIVE_BEAT_MS, type LiveFrame } from '$lib/live/wire'

/**
 * The server end of the live channel ($lib/live/wire.ts). SvelteKit has no web sockets, so the process
 * entry (scripts/serve.mjs; the e2e harness: scripts/live-upgrade.mjs's Vite plugin) hands an upgrade
 * of LIVE_PATH to the handler registered here by hooks.server.ts. It must come from this app's own page
 * (Origin: a browser sends cookies with any site's web socket) and from a signed-in person of the
 * company. The socket only ever carries topics, so what a tab may read is decided where it reads it.
 */
export type LiveSocketDeps = {
  hub: () => Promise<LiveHub>
  /** The company member this request is signed in as; null for nobody. */
  memberOf: (headers: Headers) => Promise<string | null>
}

export type LiveUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => void

/** Where the process entry finds the handler (scripts/live-upgrade.mjs names the same symbol). */
const HANDLER = Symbol.for('eigenenterprise.live.upgrade')

const liveDeps: LiveSocketDeps = {
  hub: async () => (await import('./hub')).liveHub(),
  memberOf: async (headers) => {
    const [{ auth }, { dbMemberStore }] = await Promise.all([import('$lib/server/auth'), import('$lib/server/members/db-store')])
    // Outside a request there is no response to renew the session's cookie on.
    const session = await auth.api.getSession({ headers, query: { disableRefresh: true } })
    if (!session) return null
    return (await dbMemberStore.getMember(session.user.id)) ? session.user.id : null
  },
}

function headersOf(req: IncomingMessage): Headers {
  const out = new Headers()
  for (const [name, value] of Object.entries(req.headers)) {
    if (value !== undefined) out.set(name, Array.isArray(value) ? value.join(', ') : value)
  }
  return out
}

/** The page that opens the socket is this app's own: its Origin is the host it asked for. */
export function sameOrigin(req: Pick<IncomingMessage, 'headers'>): boolean {
  const { origin, host } = req.headers
  if (!origin || !host) return false
  try {
    return new URL(origin).host === host
  } catch {
    return false
  }
}

function refuse(socket: Duplex, status: string): void {
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
}

export function createLiveUpgrade(deps: LiveSocketDeps = liveDeps): LiveUpgrade {
  // Nothing is ever read from a tab.
  const server = new WebSocketServer({ noServer: true, maxPayload: 1024 })

  const serve = (ws: WebSocket, hub: LiveHub, userId: string) => {
    let alive = true
    const send = (topics: string[]) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ topics } satisfies LiveFrame))
    }
    const leave = hub.add(userId, send)
    const beat = setInterval(() => {
      if (!alive) return ws.terminate()
      alive = false
      ws.ping()
      send([])
    }, LIVE_BEAT_MS)
    ws.on('pong', () => (alive = true))
    ws.on('error', (err) => console.warn('[live] a tab’s connection broke', err.message))
    ws.on('close', () => {
      clearInterval(beat)
      leave()
    })
  }

  return (req, socket, head) => {
    const broken = (err: Error) => console.warn('[live] a connection broke while it opened', err.message)
    socket.on('error', broken)
    void (async () => {
      if (!sameOrigin(req)) return refuse(socket, '403 Forbidden')
      const userId = await deps.memberOf(headersOf(req))
      if (!userId) return refuse(socket, '401 Unauthorized')
      const hub = await deps.hub()
      if (socket.destroyed) return
      server.handleUpgrade(req, socket, head, (ws) => {
        socket.off('error', broken)
        serve(ws, hub, userId)
      })
    })().catch((err: unknown) => {
      console.error('[live] opening a live connection failed', err)
      refuse(socket, '500 Internal Server Error')
    })
  }
}

/** Called once by hooks.server.ts: from here on the process entry's upgrades are answered. */
export function registerLiveUpgrade(): void {
  ;(globalThis as { [HANDLER]?: LiveUpgrade })[HANDLER] = createLiveUpgrade()
}
