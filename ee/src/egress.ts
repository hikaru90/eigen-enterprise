import { lookup as dnsLookup } from 'node:dns/promises'
import { mkdir, rm, stat } from 'node:fs/promises'
import { BlockList, connect as tcpConnect, createServer, isIP, type Server, type Socket } from 'node:net'
import { parseNetworkTarget } from '../../contracts/module-manifest.ts'
import { moduleIdParam, type ModuleEgressAnswer, type ModuleEgressRecord } from '../../contracts/module-workload.ts'
import { PATHS } from './paths.ts'

/**
 * Approved hosts for company modules (plan/phase-upgrades-u2.md D6 as built, 2026-12-09).
 *
 * A module unit has no network: PrivateNetwork=yes, IPAddressDeny=any, AF_UNIX only. A module
 * that lists hosts in `permissions.network` (`api.dataforseo.com:443`, approved by an admin as a
 * widening) gets one unix socket from ee, bind-mounted into its unit at
 * MODULE_EGRESS_SOCKET (contracts/module-workload.ts). Behind it, this proxy:
 *
 *   - speaks only HTTP `CONNECT host:port`: no plain-HTTP forwarding, nothing else;
 *   - lets through exactly the module's approved `host:port` entries (the socket is the module's
 *     identity: one socket per module, owned by its unit user);
 *   - resolves the name itself and refuses when any address is private, loopback, link-local,
 *     multicast, reserved or a cloud metadata address, then connects to the address it checked
 *     (so a DNS answer that changes between check and connect cannot reach inside: no rebinding);
 *   - logs every connection (module, host, port, address, bytes each way, duration) and every
 *     refusal with its reason — never contents — and keeps the last ones per module for the
 *     `modules.network` read tool.
 *
 * TLS stays end to end between the module and the host: the proxy only sees the tunnel.
 */

/** ee's side of a module's egress socket: `/run/ee/egress/<id>/egress.sock`, bind-mounted to MODULE_EGRESS_DIR. */
export const egressDirOf = (id: string): string => `${PATHS.egressDir}/${moduleIdParam.parse(id)}`
export const egressSocketOf = (id: string): string => `${egressDirOf(id)}/egress.sock`

export const EGRESS_LIMITS = {
  /** The CONNECT request head, at most. */
  headBytes: 8 * 1024,
  /** Time to send the CONNECT head, and to reach the host. */
  handshakeMs: 10_000,
  /** A tunnel with no bytes either way for this long is closed. */
  idleMs: 5 * 60_000,
  /** Open tunnels per module. */
  concurrent: 32,
  /** Connections and refusals kept per module for the read tool. */
  kept: 100,
} as const

/** One connection or refusal (contracts' moduleEgressRecordSchema): never contents. */
export type EgressRecord = ModuleEgressRecord
export type EgressOutcome = EgressRecord['outcome']
export type EgressHistory = ModuleEgressAnswer

export type EgressDeps = {
  /** All addresses of a name (dns.lookup with all: true). */
  lookup(host: string): Promise<{ address: string; family: number }[]>
  /** A TCP connection to an address ee already checked. */
  connect(address: string, port: number): Socket
  now(): number
  /** One line per connection or refusal (journald via ee's stdout). */
  log(record: EgressRecord): void
}

export const defaultEgressDeps: EgressDeps = {
  lookup: (host) => dnsLookup(host, { all: true, verbatim: true }),
  connect: (address, port) => tcpConnect({ host: address, port }),
  now: () => Date.now(),
  log: (record) => console.log(`ee egress ${JSON.stringify(record)}`),
}

// ─── Addresses a module may never reach ──────────────────────────────────────

const BLOCKED_V4: [string, number, string][] = [
  ['0.0.0.0', 8, 'this network'],
  ['10.0.0.0', 8, 'private'],
  ['100.64.0.0', 10, 'shared (carrier NAT)'],
  ['127.0.0.0', 8, 'loopback'],
  ['169.254.0.0', 16, 'link-local (cloud metadata)'],
  ['172.16.0.0', 12, 'private'],
  ['192.0.0.0', 24, 'reserved'],
  ['192.0.2.0', 24, 'documentation'],
  ['192.88.99.0', 24, 'reserved'],
  ['192.168.0.0', 16, 'private'],
  ['198.18.0.0', 15, 'benchmarking'],
  ['198.51.100.0', 24, 'documentation'],
  ['203.0.113.0', 24, 'documentation'],
  ['224.0.0.0', 4, 'multicast'],
  ['240.0.0.0', 4, 'reserved'],
]
const BLOCKED_V6: [string, number, string][] = [
  ['::', 128, 'unspecified'],
  ['::1', 128, 'loopback'],
  ['::', 96, 'IPv4-compatible'],
  ['100::', 64, 'discard'],
  ['2001::', 32, 'Teredo'],
  ['2001:db8::', 32, 'documentation'],
  ['2002::', 16, '6to4'],
  ['fc00::', 7, 'private (unique local, incl. fd00:ec2::254 metadata)'],
  ['fe80::', 10, 'link-local'],
  ['fec0::', 10, 'site-local'],
  ['ff00::', 8, 'multicast'],
]

function blockList(entries: [string, number, string][], family: 'ipv4' | 'ipv6'): { list: BlockList; reason: string }[] {
  return entries.map(([net, prefix, reason]) => {
    const list = new BlockList()
    list.addSubnet(net, prefix, family)
    return { list, reason }
  })
}
const V4 = blockList(BLOCKED_V4, 'ipv4')
const V6 = blockList(BLOCKED_V6, 'ipv6')

/** The IPv4 address inside an IPv4-mapped (::ffff:a.b.c.d) or NAT64 (64:ff9b::/96) IPv6 address. */
function embeddedV4(ip: string): string | null {
  const lower = ip.toLowerCase()
  const dotted = /^(?:::ffff:|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/.exec(lower)
  if (dotted) return dotted[1]!
  const hex = /^(?:::ffff:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower)
  if (hex) {
    const hi = parseInt(hex[1]!, 16)
    const lo = parseInt(hex[2]!, 16)
    return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`
  }
  return null
}

/** Why a module may not reach `ip`, or null for a public unicast address. Not an IP at all is refused. */
export function blockedAddress(ip: string): string | null {
  const family = isIP(ip)
  if (family === 4) return V4.find((b) => b.list.check(ip, 'ipv4'))?.reason ?? null
  if (family === 6) {
    const v4 = embeddedV4(ip)
    if (v4 !== null) return blockedAddress(v4)
    if (/^(?:::ffff:|64:ff9b::)/i.test(ip)) return 'an IPv4 address in IPv6 form that could not be read'
    return V6.find((b) => b.list.check(ip, 'ipv6'))?.reason ?? null
  }
  return 'not an IP address'
}

// ─── The proxy ───────────────────────────────────────────────────────────────

type Listener = { server: Server; socketPath: string; hosts: Set<string>; open: Set<Socket> }

const STATUS_TEXT: Record<number, string> = { 400: 'Bad Request', 403: 'Forbidden', 405: 'Method Not Allowed', 502: 'Bad Gateway', 503: 'Service Unavailable' }

export class EgressProxy {
  private readonly listeners = new Map<string, Listener>()
  private readonly kept = new Map<string, { connections: EgressRecord[]; refused: EgressRecord[] }>()

  constructor(private readonly deps: EgressDeps = defaultEgressDeps) {}

  /**
   * Opens (or keeps) the module's socket at `socketPath` and sets its approved hosts. A module
   * whose list changed keeps its socket; the new list counts from the next connection.
   */
  async open(id: string, hosts: readonly string[], socketPath: string): Promise<void> {
    for (const h of hosts) parseNetworkTarget(h)
    const have = this.listeners.get(id)
    if (have && have.socketPath === socketPath) {
      have.hosts = new Set(hosts)
      return
    }
    if (have) await this.close(id)
    await mkdir(socketPath.slice(0, socketPath.lastIndexOf('/')), { recursive: true })
    await rm(socketPath, { force: true })
    const listener: Listener = { server: createServer(), socketPath, hosts: new Set(hosts), open: new Set() }
    listener.server.on('connection', (conn) => this.handle(id, listener, conn))
    await new Promise<void>((resolve, reject) => {
      listener.server.once('error', reject)
      listener.server.listen(socketPath, () => {
        listener.server.off('error', reject)
        resolve()
      })
    })
    this.listeners.set(id, listener)
  }

  /** Closes the module's socket and every open tunnel. */
  async close(id: string): Promise<void> {
    const l = this.listeners.get(id)
    if (!l) return
    this.listeners.delete(id)
    for (const s of l.open) s.destroy()
    await new Promise<void>((resolve) => l.server.close(() => resolve()))
    await rm(l.socketPath, { force: true })
  }

  async closeAll(): Promise<void> {
    for (const id of [...this.listeners.keys()]) await this.close(id)
  }

  /** The module's approved hosts (as open now) and its last connections and refusals, newest first. */
  history(id: string): EgressHistory {
    const k = this.kept.get(id)
    return {
      hosts: [...(this.listeners.get(id)?.hosts ?? [])].sort(),
      connections: [...(k?.connections ?? [])].reverse(),
      refused: [...(k?.refused ?? [])].reverse(),
    }
  }

  private record(r: EgressRecord): void {
    this.deps.log(r)
    const k = this.kept.get(r.module) ?? { connections: [], refused: [] }
    this.kept.set(r.module, k)
    const list = r.outcome === 'connected' ? k.connections : k.refused
    list.push(r)
    if (list.length > EGRESS_LIMITS.kept) list.shift()
  }

  private handle(id: string, l: Listener, conn: Socket): void {
    const started = this.deps.now()
    const at = new Date(started).toISOString()
    let head = Buffer.alloc(0)
    let done = false
    const base = { at, module: id, bytesOut: 0, bytesIn: 0 }
    const answer = (status: number, outcome: Exclude<EgressOutcome, 'connected'>, reason: string, target: { host: string; port: number | null }, address: string | null = null) => {
      done = true
      this.record({ ...base, ...target, outcome, reason, address, ms: this.deps.now() - started })
      const body = `ee egress: ${reason}\n`
      conn.end(`HTTP/1.1 ${status} ${STATUS_TEXT[status]}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`)
    }
    // Only the head has this limit; the tunnel sets its own idle limit once connected.
    conn.setTimeout(EGRESS_LIMITS.handshakeMs, () => {
      if (!done) answer(400, 'refused', 'no CONNECT request in time', { host: '', port: null })
    })
    conn.on('error', () => conn.destroy())
    const onData = (chunk: Buffer) => {
      head = Buffer.concat([head, chunk])
      const end = head.indexOf('\r\n\r\n')
      if (end < 0) {
        if (head.length > EGRESS_LIMITS.headBytes) {
          conn.off('data', onData)
          answer(400, 'refused', 'the request head is too large', { host: '', port: null })
        }
        return
      }
      conn.off('data', onData)
      conn.pause()
      done = true
      const rest = head.subarray(end + 4)
      const line = head.subarray(0, end).toString('latin1').split('\r\n')[0]!
      void this.tunnel(id, l, conn, line, rest, answer, base, started)
    }
    conn.on('data', onData)
  }

  private async tunnel(
    id: string,
    l: Listener,
    conn: Socket,
    line: string,
    rest: Buffer,
    answer: (status: number, outcome: 'refused' | 'failed', reason: string, target: { host: string; port: number | null }, address?: string | null) => void,
    base: { at: string; module: string; bytesOut: number; bytesIn: number },
    started: number,
  ): Promise<void> {
    const m = /^([A-Z]+) (\S+) HTTP\/1\.[01]$/.exec(line)
    if (!m) return answer(400, 'refused', 'not an HTTP request', { host: '', port: null })
    const [, method, target] = m as unknown as [string, string, string]
    if (method !== 'CONNECT') {
      return answer(405, 'refused', `only CONNECT is proxied (https); ${method} is not forwarded`, { host: target.slice(0, 255), port: null })
    }
    let host: string
    let port: number
    try {
      ;({ host, port } = parseNetworkTarget(target))
    } catch (err) {
      return answer(403, 'refused', `"${target.slice(0, 255)}" is not a host:port a module may reach (${(err as Error).message})`, { host: target.slice(0, 255), port: null })
    }
    const where = { host, port }
    if (!l.hosts.has(`${host}:${port}`)) {
      return answer(403, 'refused', `${host}:${port} is not in this module's permissions.network`, where)
    }
    if (l.open.size >= EGRESS_LIMITS.concurrent) {
      return answer(503, 'refused', `more than ${EGRESS_LIMITS.concurrent} connections at once`, where)
    }
    let addresses: { address: string }[]
    try {
      addresses = await this.deps.lookup(host)
    } catch (err) {
      return answer(502, 'failed', `${host} could not be resolved (${(err as NodeJS.ErrnoException).code ?? (err as Error).message})`, where)
    }
    if (addresses.length === 0) return answer(502, 'failed', `${host} has no address`, where)
    for (const a of addresses) {
      const why = blockedAddress(a.address)
      if (why) return answer(403, 'refused', `${host} resolves to ${a.address} (${why}); modules reach only public addresses`, where, a.address)
    }
    const address = addresses[0]!.address
    const upstream = this.deps.connect(address, port)
    l.open.add(conn)
    let connected = false
    let bytesOut = 0
    let bytesIn = 0
    const finish = (reason: string | null) => {
      if (!l.open.delete(conn)) return
      upstream.destroy()
      conn.destroy()
      if (connected) this.record({ ...base, ...where, outcome: 'connected', reason, address, bytesOut, bytesIn, ms: this.deps.now() - started })
    }
    upstream.setTimeout(EGRESS_LIMITS.handshakeMs)
    upstream.once('timeout', () => {
      if (!connected) {
        l.open.delete(conn)
        upstream.destroy()
        answer(502, 'failed', `${host}:${port} (${address}) did not answer within ${EGRESS_LIMITS.handshakeMs / 1000} s`, where, address)
      } else finish('idle')
    })
    upstream.once('error', (err: NodeJS.ErrnoException) => {
      if (!connected) {
        l.open.delete(conn)
        answer(502, 'failed', `${host}:${port} (${address}) could not be reached (${err.code ?? err.message})`, where, address)
      } else finish(err.code ?? err.message)
    })
    upstream.once('connect', () => {
      connected = true
      upstream.setTimeout(EGRESS_LIMITS.idleMs)
      conn.setTimeout(EGRESS_LIMITS.idleMs, () => finish('idle'))
      conn.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      if (rest.length > 0) {
        bytesOut += rest.length
        upstream.write(rest)
      }
      conn.on('data', (c: Buffer) => {
        bytesOut += c.length
        if (!upstream.write(c)) conn.pause()
      })
      upstream.on('drain', () => conn.resume())
      upstream.on('data', (c: Buffer) => {
        bytesIn += c.length
        if (!conn.write(c)) upstream.pause()
      })
      conn.on('drain', () => upstream.resume())
      upstream.on('end', () => conn.end())
      conn.on('end', () => upstream.end())
      upstream.on('close', () => finish(null))
      conn.on('close', () => finish(null))
      conn.resume()
    })
  }
}

/**
 * The egress control of an ee process that is not the daemon (`ee install` reconciles beside the
 * running daemon, then restarts it): only the daemon serves egress sockets, so this one checks
 * that the module's socket is being served and never opens, closes or takes one over.
 */
export const egressServedByDaemon: Pick<EgressProxy, 'open' | 'close' | 'history'> = {
  open: async (id, _hosts, socketPath) => {
    const s = await stat(socketPath).catch(() => null)
    if (!s?.isSocket()) throw new Error(`ee's daemon is not serving ${id}'s egress socket ${socketPath} (it does once it runs again)`)
  },
  // The daemon closes it on its own next reconcile.
  close: async () => {},
  history: () => {
    throw new Error("only ee's daemon keeps the egress history")
  },
}
