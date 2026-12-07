import { z } from 'zod'
import { signFleetRequest } from '../fleet/protocol.ts'

/**
 * eCloud's key store for self-hosted servers (plan/phase-server-encryption.md §2). Two calls: connect
 * once with a one-time code, then ask for this server's volume key, signed with the server's own key.
 * Nothing else goes over this connection: it is not managed mode.
 */
export const SERVER_KEY_PATHS = { connect: '/api/server-keys/v1/connect', key: '/api/server-keys/v1/key' } as const

export const connectRequestV1 = z.object({ token: z.string().min(32).max(128), publicKey: z.string().min(40).max(200), name: z.string().min(1).max(253) }).strict()
export const connectAnswerV1 = z.object({ serverId: z.uuid() }).strict()
export const keyRequestV1 = z.object({ reason: z.enum(['encrypt', 'boot']) }).strict()
/** 32 random bytes, base64. These 44 characters are the LUKS passphrase. */
export const keyAnswerV1 = z.object({ key: z.string().regex(/^[A-Za-z0-9+/]{43}=$/) }).strict()

/** `eec1.<base64url origin>.<token>`: the code names its eCloud, so the person pastes one thing. */
export function parseConnectCode(raw: string): { cloud: string; token: string } {
  const m = /^eec1\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{32,128})$/.exec(raw.trim())
  if (!m) throw new CloudError('refused', 'that is not a connection code from eCloud (it starts with eec1.)')
  const text = Buffer.from(m[1]!, 'base64url').toString('utf8')
  const url = URL.canParse(text) ? new URL(text) : null
  if (!url || url.protocol !== 'https:' || url.origin !== text) throw new CloudError('refused', 'the connection code names no https address')
  return { cloud: url.origin, token: m[2]! }
}

/** refused: eCloud said no, asking again with the same request changes nothing. unreachable: worth another try. */
export class CloudError extends Error {
  constructor(
    readonly kind: 'refused' | 'unreachable',
    message: string,
  ) {
    super(message)
  }
}

export type CloudDeps = { fetch: typeof fetch; now(): number }

async function post(d: CloudDeps, cloud: string, path: string, body: string, headers: Record<string, string>): Promise<unknown> {
  let res: Response
  let text: string
  try {
    res = await d.fetch(`${cloud}${path}`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body, redirect: 'error', signal: AbortSignal.timeout(20_000) })
    text = await res.text()
  } catch (err) {
    throw new CloudError('unreachable', `${cloud} is not reachable: ${(err as Error).message}`)
  }
  const data = ((): unknown => {
    try {
      return JSON.parse(text)
    } catch {
      return null
    }
  })()
  if (res.ok) return data
  const why = (data as { error?: unknown } | null)?.error
  // 409 is a replayed signature: the next try signs a new timestamp.
  const refused = res.status >= 400 && res.status < 500 && ![408, 409, 429].includes(res.status) && typeof why === 'string'
  throw new CloudError(refused ? 'refused' : 'unreachable', `${cloud} answered ${res.status}${typeof why === 'string' ? `: ${why.slice(0, 300)}` : ''}`)
}

export async function connectServer(d: CloudDeps, i: { cloud: string; token: string; publicKey: string; name: string }): Promise<{ serverId: string }> {
  const body = JSON.stringify(connectRequestV1.parse({ token: i.token, publicKey: i.publicKey, name: i.name }))
  return connectAnswerV1.parse(await post(d, i.cloud, SERVER_KEY_PATHS.connect, body, {}))
}

export async function fetchVolumeKey(d: CloudDeps, i: { cloud: string; serverId: string; privateKey: string; reason: 'encrypt' | 'boot' }): Promise<string> {
  const body = JSON.stringify(keyRequestV1.parse({ reason: i.reason }))
  const headers = signFleetRequest({ boxId: i.serverId, privateKey: i.privateKey, method: 'POST', path: SERVER_KEY_PATHS.key, body, now: d.now() })
  const answer = keyAnswerV1.safeParse(await post(d, i.cloud, SERVER_KEY_PATHS.key, body, headers))
  // Never put the answer itself in a message.
  if (!answer.success) throw new CloudError('unreachable', `${i.cloud} answered without a key`)
  return answer.data.key
}
