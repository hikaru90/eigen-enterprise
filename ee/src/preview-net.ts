import type { System } from './system.ts'
import { mustRun } from './system.ts'
import { PATHS } from './paths.ts'

/**
 * The network a Drive app preview runs in (plan/phase-drive-app-preview.md,
 * isolation follow-up 2026-11-20): its own network namespace, joined to the
 * box by one veth pair. Outbound it reaches the internet (npm registry, the
 * APIs a dev server calls) through NAT; it can't reach the box itself
 * (loopback services, Caddy's internal listeners, any of the box's
 * addresses) or private ranges (LAN, cloud metadata), except the DNS
 * servers. Caddy reaches the dev server through a small forwarder inside the
 * namespace on NS_ADDR:FORWARD_PORT.
 *
 * Why not IPAddressDeny=localhost on the unit: systemd's IP filter applies
 * to both directions, so it also drops Caddy's proxied connections in.
 */
export const PREVIEW_NETNS = 'ee-preview'
export const NETNS_PATH = `/run/netns/${PREVIEW_NETNS}`
export const HOST_IF = 'ee-pv0'
export const NS_IF = 'ee-pv1'
export const HOST_ADDR = '10.237.0.1'
export const NS_ADDR = '10.237.0.2'
export const NET_CIDR = '10.237.0.0/30'
/** Where the in-namespace forwarder listens; Caddy dials NS_ADDR:FORWARD_PORT. */
export const FORWARD_PORT = 8080
export const NFT_TABLE = 'ee_preview'
export const PREVIEW_RESOLV = `${PATHS.root}/preview-net/resolv.conf`
export const PREVIEW_NFT = `${PATHS.root}/preview-net/ruleset.nft`

/** One sandbox's own network: its namespace and the veth pair that joins it to the box. */
export type SandboxLink = { netns: string; hostIf: string; nsIf: string; hostAddr: string; nsAddr: string; cidr: string }

export const PREVIEW_LINK: SandboxLink = { netns: PREVIEW_NETNS, hostIf: HOST_IF, nsIf: NS_IF, hostAddr: HOST_ADDR, nsAddr: NS_ADDR, cidr: NET_CIDR }

/** The co-workers' browser (browser/service.ts): the same limits, a namespace of its own. */
export const BROWSER_LINK: SandboxLink = {
  netns: 'ee-browser',
  hostIf: 'ee-br0',
  nsIf: 'ee-br1',
  hostAddr: '10.237.0.5',
  nsAddr: '10.237.0.6',
  cidr: '10.237.0.4/30',
}

/** Every sandbox is in the one table: its forward chain is closed by default, so a second table could never open it again. */
const LINKS = [PREVIEW_LINK, BROWSER_LINK]

/** Address ranges a preview never reaches (besides the box itself), except its DNS servers. */
const PRIVATE_V4 = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '169.254.0.0/16', '100.64.0.0/10', '127.0.0.0/8']

export type PreviewNet = {
  /** The resolv.conf the preview units see, and the path it is mounted over (resolv.conf's real file). */
  resolvConf: string
  resolvTarget: string
}

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/

/** IPv4 `nameserver` lines of a resolv.conf, loopback ones left out (a stub resolver on the host is unreachable from the namespace). */
export function parseResolvers(text: string): string[] {
  const out: string[] = []
  for (const line of text.split('\n')) {
    const m = /^\s*nameserver\s+(\S+)/.exec(line)
    const addr = m?.[1]
    if (!addr || !IPV4.test(addr) || addr.startsWith('127.')) continue
    if (!out.includes(addr)) out.push(addr)
  }
  return out
}

/**
 * The nftables table, replaced atomically on every apply (the leading
 * add+delete is the idempotent-replace idiom). ee boxes run no Docker and no
 * other router, so forwarding is closed for everything but the sandboxes' links.
 */
export function nftRuleset(resolvers: readonly string[]): string {
  if (resolvers.length === 0) throw new Error('nftRuleset: at least one DNS server is required')
  const dns = `{ ${resolvers.join(', ')} }`
  return [
    `table inet ${NFT_TABLE} {}`,
    `delete table inet ${NFT_TABLE}`,
    `table inet ${NFT_TABLE} {`,
    '  chain input {',
    '    type filter hook input priority -10; policy accept;',
    ...LINKS.flatMap((l) => [`    iifname "${l.hostIf}" ct state established,related accept`, `    iifname "${l.hostIf}" drop`]),
    '  }',
    '  chain forward {',
    '    type filter hook forward priority -10; policy drop;',
    ...LINKS.flatMap((l) => [
      `    iifname "${l.hostIf}" ip daddr ${dns} meta l4proto { udp, tcp } th dport 53 accept`,
      `    iifname "${l.hostIf}" ip daddr { ${PRIVATE_V4.join(', ')} } drop`,
      `    iifname "${l.hostIf}" meta nfproto ipv4 accept`,
      `    oifname "${l.hostIf}" ct state established,related accept`,
    ]),
    '  }',
    '  chain postrouting {',
    '    type nat hook postrouting priority 100;',
    ...LINKS.map((l) => `    ip saddr ${l.cidr} oifname != "${l.hostIf}" masquerade`),
    '  }',
    '}',
    '',
  ].join('\n')
}

/** The DNS servers the box itself uses upstream: resolv.conf, else systemd-resolved's upstream list. */
async function upstreamResolvers(sys: System): Promise<string[]> {
  const direct = parseResolvers((await sys.readFile('/etc/resolv.conf')) ?? '')
  if (direct.length > 0) return direct
  const resolved = parseResolvers((await sys.readFile('/run/systemd/resolve/resolv.conf')) ?? '')
  if (resolved.length > 0) return resolved
  throw new Error('no DNS server for previews: /etc/resolv.conf and /run/systemd/resolve/resolv.conf list no non-loopback IPv4 nameserver')
}

/**
 * Set up (or repair) one sandbox's network. Idempotent: the namespace and the
 * veth pair are created when missing, addresses and routes are (re)applied,
 * the nftables table is replaced. Fails loud: a sandbox never runs on the
 * host network.
 */
export async function ensureSandboxNet(sys: System, link: SandboxLink): Promise<PreviewNet> {
  const resolvers = await upstreamResolvers(sys)
  const namespaces = await mustRun(sys, 'ip', ['netns', 'list'])
  if (!namespaces.split('\n').some((l) => l.trim().split(/\s+/)[0] === link.netns)) {
    await mustRun(sys, 'ip', ['netns', 'add', link.netns])
  }
  const shown = await sys.run('ip', ['link', 'show', link.hostIf])
  if (shown.code !== 0) {
    await mustRun(sys, 'ip', ['link', 'add', link.hostIf, 'type', 'veth', 'peer', 'name', link.nsIf])
    await mustRun(sys, 'ip', ['link', 'set', link.nsIf, 'netns', link.netns])
  }
  await mustRun(sys, 'ip', ['addr', 'replace', `${link.hostAddr}/30`, 'dev', link.hostIf])
  await mustRun(sys, 'ip', ['link', 'set', link.hostIf, 'up'])
  await mustRun(sys, 'ip', ['-n', link.netns, 'addr', 'replace', `${link.nsAddr}/30`, 'dev', link.nsIf])
  await mustRun(sys, 'ip', ['-n', link.netns, 'link', 'set', link.nsIf, 'up'])
  await mustRun(sys, 'ip', ['-n', link.netns, 'link', 'set', 'lo', 'up'])
  await mustRun(sys, 'ip', ['-n', link.netns, 'route', 'replace', 'default', 'via', link.hostAddr])
  await mustRun(sys, 'sysctl', ['-qw', 'net.ipv4.ip_forward=1'])
  await sys.mkdirp(`${PATHS.root}/preview-net`, 0o755)
  // A file, not stdin: nft refuses a pipe ("Not a regular file: /dev/stdin").
  await sys.writeFile(PREVIEW_NFT, nftRuleset(resolvers), 0o600)
  await mustRun(sys, 'nft', ['-f', PREVIEW_NFT])
  await sys.writeFile(PREVIEW_RESOLV, resolvers.map((r) => `nameserver ${r}`).join('\n') + '\n', 0o644)
  // /etc/resolv.conf may be a symlink (systemd-resolved's stub): mount over the file it points at.
  const resolvTarget = (await mustRun(sys, 'readlink', ['-f', '/etc/resolv.conf'])).trim()
  if (!resolvTarget.startsWith('/')) throw new Error(`readlink -f /etc/resolv.conf gave "${resolvTarget}"`)
  return { resolvConf: PREVIEW_RESOLV, resolvTarget }
}

/** The preview's network. */
export const ensurePreviewNet = (sys: System): Promise<PreviewNet> => ensureSandboxNet(sys, PREVIEW_LINK)

/**
 * The in-namespace forwarder: NS_ADDR:FORWARD_PORT → the dev server's own
 * listener (often only 127.0.0.1 or [::1] inside the namespace). Plain TCP
 * piping, so HTTP and websockets (hot reload) both pass.
 */
export function forwarderScript(target: { host: string; port: number }): string {
  const host = target.host.replace(/^\[|\]$/g, '')
  return [
    "const net = require('node:net')",
    `const server = net.createServer((c) => { const u = net.connect(${target.port}, ${JSON.stringify(host)}); c.pipe(u); u.pipe(c); const end = () => { c.destroy(); u.destroy() }; c.on('error', end); u.on('error', end); c.on('close', end); u.on('close', end) })`,
    `server.listen(${FORWARD_PORT}, ${JSON.stringify(NS_ADDR)})`,
  ].join('; ')
}
