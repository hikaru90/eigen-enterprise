import { execFile, execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer as createHttpsServer } from 'node:https'
import { connect, createServer, type Server, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { blockedAddress, EgressProxy, type EgressDeps, type EgressRecord } from './egress.ts'

/**
 * The egress proxy over a real unix socket. DNS is a table; "the internet" is one local echo
 * server that every allowed connect is pointed at (its 127.0.0.1 address would itself be refused).
 */

let dir: string
let echo: Server
let echoPort: number
let proxy: EgressProxy
let logged: EgressRecord[]
let connects: { address: string; port: number }[]
let dns: Record<string, string[]>

const PUBLIC = '93.184.215.14'

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ee-egress-'))
  echo = createServer((s) => s.on('data', (d) => s.write(Buffer.concat([Buffer.from('echo:'), d]))))
  await new Promise<void>((r) => echo.listen(0, '127.0.0.1', () => r()))
  echoPort = (echo.address() as { port: number }).port
  logged = []
  connects = []
  dns = {
    'api.dataforseo.com': [PUBLIC],
    'rebind.example-attacker.com': ['127.0.0.1'],
    'private.example-attacker.com': ['10.1.2.3'],
    'metadata.example-attacker.com': ['169.254.169.254'],
    'mixed.example-attacker.com': [PUBLIC, '192.168.1.1'],
    'mapped.example-attacker.com': ['::ffff:127.0.0.1'],
    'v6local.example-attacker.com': ['fd00:ec2::254'],
  }
  const deps: EgressDeps = {
    lookup: async (host) => {
      const a = dns[host]
      if (!a) throw Object.assign(new Error('not found'), { code: 'ENOTFOUND' })
      return a.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }))
    },
    connect: (address, port) => {
      connects.push({ address, port })
      return connect({ host: '127.0.0.1', port: echoPort })
    },
    now: () => Date.now(),
    log: (r) => logged.push(r),
  }
  proxy = new EgressProxy(deps)
})

afterEach(async () => {
  await proxy.closeAll()
  await new Promise<void>((r) => echo.close(() => r()))
  await rm(dir, { recursive: true, force: true })
})

/** Sends `head`, returns the proxy's answer line and the open socket. */
async function ask(socketPath: string, head: string): Promise<{ status: number; body: string; socket: Socket }> {
  const socket = connect(socketPath)
  await new Promise<void>((r, j) => socket.once('connect', r).once('error', j))
  socket.write(head)
  const text = await new Promise<string>((resolve) => {
    let buf = ''
    const onData = (d: Buffer) => {
      buf += d.toString()
      const end = buf.indexOf('\r\n\r\n')
      if (end >= 0 && (buf.startsWith('HTTP/1.1 200') || buf.includes('\n', end + 4))) {
        socket.off('data', onData)
        resolve(buf)
      }
    }
    socket.on('data', onData)
    socket.on('end', () => resolve(buf))
  })
  const status = Number(/^HTTP\/1\.1 (\d{3})/.exec(text)?.[1])
  return { status, body: text.slice(text.indexOf('\r\n\r\n') + 4), socket }
}

const connectTo = (target: string) => `CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`

async function settle(): Promise<void> {
  await new Promise((r) => setTimeout(r, 30))
}

describe('the egress proxy', () => {
  it('tunnels an approved host:port to the address it resolved, and logs the bytes, never contents', async () => {
    const sock = join(dir, 'seo', 'egress.sock')
    await proxy.open('seo', ['api.dataforseo.com:443'], sock)
    const { status, socket } = await ask(sock, connectTo('api.dataforseo.com:443'))
    expect(status).toBe(200)
    expect(connects).toEqual([{ address: PUBLIC, port: 443 }])
    socket.write('ping')
    const back = await new Promise<string>((r) => socket.once('data', (d) => r(d.toString())))
    expect(back).toBe('echo:ping')
    socket.end()
    await settle()
    expect(logged).toEqual([
      expect.objectContaining({ module: 'seo', host: 'api.dataforseo.com', port: 443, outcome: 'connected', address: PUBLIC, bytesOut: 4, bytesIn: 9 }),
    ])
    expect(JSON.stringify(logged)).not.toContain('ping')
    expect(proxy.history('seo')).toMatchObject({ hosts: ['api.dataforseo.com:443'], connections: [{ host: 'api.dataforseo.com' }], refused: [] })
  })

  it('refuses a host or port that is not approved, and plain HTTP', async () => {
    const sock = join(dir, 'seo', 'egress.sock')
    await proxy.open('seo', ['api.dataforseo.com:443'], sock)
    for (const target of ['api.stripe.com:443', 'api.dataforseo.com:80', 'api.dataforseo.com:8443']) {
      const r = await ask(sock, connectTo(target))
      expect(r.status, target).toBe(403)
      expect(r.body).toContain("is not in this module's permissions.network")
    }
    const plain = await ask(sock, 'GET http://api.dataforseo.com/ HTTP/1.1\r\nHost: api.dataforseo.com\r\n\r\n')
    expect(plain.status).toBe(405)
    for (const target of ['127.0.0.1:443', '[::1]:443', '169.254.169.254:80']) {
      expect((await ask(sock, connectTo(target))).status, target).toBe(403)
    }
    expect(connects).toEqual([])
    const refused = proxy.history('seo').refused
    expect(refused).toHaveLength(7)
    expect(refused.every((r) => r.outcome === 'refused' && r.reason)).toBe(true)
    expect(logged).toHaveLength(7)
  })

  it('refuses an approved name that resolves to loopback, private, metadata or mapped addresses (DNS rebinding)', async () => {
    const hosts = Object.keys(dns).filter((h) => h !== 'api.dataforseo.com').map((h) => `${h}:443`)
    const sock = join(dir, 'evil', 'egress.sock')
    await proxy.open('evil', hosts, sock)
    for (const target of hosts) {
      const r = await ask(sock, connectTo(target))
      expect(r.status, target).toBe(403)
      expect(r.body).toContain('modules reach only public addresses')
    }
    expect(connects).toEqual([])
    expect(proxy.history('evil').refused.map((r) => r.address)).toEqual(
      expect.arrayContaining(['127.0.0.1', '10.1.2.3', '169.254.169.254', '192.168.1.1', '::ffff:127.0.0.1', 'fd00:ec2::254']),
    )
  })

  it('a changed list counts from the next connection; a closed module has no socket', async () => {
    const sock = join(dir, 'seo', 'egress.sock')
    await proxy.open('seo', ['api.dataforseo.com:443'], sock)
    await proxy.open('seo', [], sock)
    expect((await ask(sock, connectTo('api.dataforseo.com:443'))).status).toBe(403)
    await proxy.close('seo')
    const s = connect(sock)
    await expect(new Promise((r, j) => s.once('connect', r).once('error', j))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('a name that does not resolve is a failure, not a connection', async () => {
    const sock = join(dir, 'seo', 'egress.sock')
    await proxy.open('seo', ['gone.dataforseo.com:443'], sock)
    const r = await ask(sock, connectTo('gone.dataforseo.com:443'))
    expect(r.status).toBe(502)
    expect(proxy.history('seo').refused[0]).toMatchObject({ outcome: 'failed', reason: expect.stringContaining('ENOTFOUND') })
  })
})

describe('blockedAddress', () => {
  it('refuses every non-public range and lets public unicast through', () => {
    for (const ip of ['127.0.0.1', '10.0.0.1', '172.16.0.1', '172.31.255.255', '192.168.0.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '::1', '::', 'fe80::1', 'fd00:ec2::254', 'fc00::1', '::ffff:10.0.0.1', '::ffff:7f00:1', '64:ff9b::a9fe:a9fe', 'ff02::1', 'not-an-ip']) {
      expect(blockedAddress(ip), ip).not.toBeNull()
    }
    for (const ip of ['93.184.215.14', '8.8.8.8', '172.32.0.1', '2606:4700:4700::1111', '::ffff:8.8.8.8']) {
      expect(blockedAddress(ip), ip).toBeNull()
    }
  })
})

describe('the SDK: a plain fetch in a module goes through the egress socket', () => {
  const SDK = join(import.meta.dirname, '../../contracts/sdk/module-egress.ts')

  it('reaches an approved host over https end to end, and an unapproved one fails with the reason', async () => {
    // A cert for api.dataforseo.com, trusted by the child only (NODE_EXTRA_CA_CERTS).
    const key = join(dir, 'key.pem')
    const cert = join(dir, 'cert.pem')
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=api.dataforseo.com', '-addext', 'subjectAltName=DNS:api.dataforseo.com'], { stdio: 'ignore' })
    const seen: string[] = []
    const https = createHttpsServer({ key: await readFile(key), cert: await readFile(cert) }, (req, res) => {
      seen.push(`${req.method} ${req.headers.host} ${req.url}`)
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ status_code: 20000 }))
    })
    await new Promise<void>((r) => https.listen(0, '127.0.0.1', () => r()))
    const httpsPort = (https.address() as { port: number }).port
    const tunnels = new EgressProxy({
      lookup: async (host) => (host === 'api.dataforseo.com' ? [{ address: PUBLIC, family: 4 }] : []),
      connect: () => connect({ host: '127.0.0.1', port: httpsPort }),
      now: () => Date.now(),
      log: (r) => logged.push(r),
    })
    const sock = join(dir, 'seo', 'egress.sock')
    await tunnels.open('seo', ['api.dataforseo.com:443'], sock)
    const script = join(dir, 'module.mjs')
    await writeFile(
      script,
      [
        `await import(${JSON.stringify(SDK)})`,
        'const out = {}',
        "const r = await fetch('https://api.dataforseo.com/v3/serp/ping', { method: 'POST', body: JSON.stringify({ q: 'x' }) })",
        'out.ok = { status: r.status, body: await r.json() }',
        "out.refused = await fetch('https://api.stripe.com/v1').then(() => 'reached', (e) => String(e.cause?.message ?? e))",
        "out.plain = await fetch('http://api.dataforseo.com/').then(() => 'reached', (e) => String(e.cause?.message ?? e))",
        'console.log(JSON.stringify(out))',
      ].join('\n'),
    )
    try {
      const stdout = await new Promise<string>((resolve, reject) =>
        execFile(process.execPath, ['--experimental-strip-types', '--no-warnings', script], { env: { PATH: process.env.PATH, NODE_EXTRA_CA_CERTS: cert, EE_MODULE_ID: 'seo', EE_MODULE_EGRESS_SOCKET: sock }, timeout: 20_000 }, (err, out, errOut) =>
          err ? reject(new Error(`${err.message} (exit ${String(err.code)}, signal ${String(err.signal)})\n${out}\n${errOut}`)) : resolve(out),
        ),
      )
      const out = JSON.parse(stdout.trim().split('\n').at(-1)!)
      expect(out.ok).toEqual({ status: 200, body: { status_code: 20000 } })
      expect(seen).toEqual(['POST api.dataforseo.com /v3/serp/ping'])
      expect(out.refused).toContain("api.stripe.com:443 is not in this module's permissions.network")
      expect(out.plain).toContain('https only')
      const history = tunnels.history('seo')
      expect(history.connections).toEqual([expect.objectContaining({ host: 'api.dataforseo.com', port: 443, outcome: 'connected', address: PUBLIC })])
      expect(history.connections[0]!.bytesOut).toBeGreaterThan(0)
      expect(history.refused).toEqual([expect.objectContaining({ host: 'api.stripe.com', outcome: 'refused' })])
    } finally {
      await tunnels.closeAll()
      await new Promise<void>((r) => https.close(() => r()))
    }
  }, 30_000)

  it('inside a unit without approved hosts, fetch says to list the host', async () => {
    const script = join(dir, 'module.mjs')
    await writeFile(script, `await import(${JSON.stringify(SDK)})\nconsole.log(await fetch('https://api.dataforseo.com/').then(() => 'reached', (e) => String(e.cause?.message ?? e)))\n`)
    const stdout = execFileSync(process.execPath, ['--experimental-strip-types', '--no-warnings', script], { env: { PATH: process.env.PATH, EE_MODULE_ID: 'seo' }, encoding: 'utf8' })
    expect(stdout).toContain('module seo has no approved hosts: list "api.dataforseo.com:443" in module.yaml permissions.network')
  })
})
