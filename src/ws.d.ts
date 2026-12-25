/** The part of `ws` the live channel uses (src/lib/server/live/socket.ts); the package ships no types. */
declare module 'ws' {
  import type { IncomingMessage } from 'node:http'
  import type { Duplex } from 'node:stream'

  export class WebSocket {
    readonly OPEN: number
    readonly readyState: number
    send(data: string): void
    ping(): void
    terminate(): void
    close(): void
    on(event: 'pong' | 'close', listener: () => void): this
    on(event: 'error', listener: (err: Error) => void): this
  }

  export class WebSocketServer {
    constructor(options: { noServer: true; maxPayload: number })
    handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer, done: (ws: WebSocket) => void): void
  }
}
