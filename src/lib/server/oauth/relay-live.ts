import { APP_VERSION } from '$lib/app-version'
import { hubRegisterV1, signHubRequest } from '$lib/contribute/contract'
import { getPort } from '$lib/module-host/ports'
import type { ContributeInstallIdentity, ContributeInstallKey } from '$lib/ports/contribute'
import { env } from '$lib/server/env/private-env'
import { installKeyOf } from '$lib/server/install-key'
import { createRelayClient, type RelayClient, type RelayIdentity } from './relay'

/**
 * The live sign-in relay client (plan/phase-connect-relay.md §4): the relay at CONNECT_RELAY_URL
 * (no default: unset = no relay), reached with the install's one Ed25519 identity from Contribute's
 * port `contribute.install-identity`. Because the relay has its own neutral origin
 * (e.g. https://connect.eigenenterprise.app, separate from CONTRIBUTE_HUB_URL), this client
 * registers its public key directly at `<CONNECT_RELAY_URL>/api/hub/register` on first use (and
 * again after a 401), then signs every `/api/hub/connect/*` request with the same key.
 */

export const RELAY_TIMEOUT_MS = 15_000

const defaultKey = async (): Promise<ContributeInstallKey> => installKeyOf(await getPort<ContributeInstallIdentity>('contribute.install-identity'))

export function relayOrigin(raw: string): string {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    throw new Error(`CONNECT_RELAY_URL is not a URL: ${JSON.stringify(raw)}`)
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error(`CONNECT_RELAY_URL must be http(s), got ${u.protocol}`)
  return u.origin
}

function errorDetail(text: string): string {
  try {
    const parsed = JSON.parse(text) as { error?: unknown }
    if (typeof parsed?.error === 'string' && parsed.error.trim()) return parsed.error.trim().slice(0, 200)
  } catch {
    // Plain text fallback below.
  }
  return text.trim().slice(0, 200)
}

export function liveRelayIdentity(
  origin: string,
  fetchFn: typeof fetch = fetch,
  getKey: () => Promise<ContributeInstallKey> = defaultKey,
): RelayIdentity {
  let registered = false
  let registering: Promise<string | null> | null = null

  async function registerOnce(): Promise<string | null> {
    const key = await getKey()
    const body = JSON.stringify(hubRegisterV1.parse({ v: 1, install_id: key.installId, public_key: key.publicKey, app_version: APP_VERSION }))
    let res: Response
    try {
      res = await fetchFn(`${origin}/api/hub/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
        signal: AbortSignal.timeout(RELAY_TIMEOUT_MS),
        redirect: 'error',
      })
    } catch (err) {
      return `Could not reach eigenEnterprise’s sign-in relay (${origin}): ${err instanceof Error ? err.message : String(err)}`
    }
    if (res.status === 200 || res.status === 201) {
      registered = true
      return null
    }
    const detail = errorDetail(await res.text().catch(() => ''))
    if (res.status === 403) {
      return `This install is not allowed to use eigenEnterprise’s sign-in relay (${detail || 'revoked'}).`
    }
    return `Registering with eigenEnterprise’s sign-in relay failed (HTTP ${res.status}${detail ? `: ${detail}` : ''}).`
  }

  return {
    async ready() {
      if (registered) return null
      registering ??= registerOnce().finally(() => {
        registering = null
      })
      return registering
    },
    async send(req) {
      const key = await getKey()
      const headers = signHubRequest({ method: req.method, path: req.path, body: req.body, installId: key.installId, privateKey: key.privateKey, now: Date.now() })
      const res = await fetchFn(`${origin}${req.path}`, {
        method: req.method,
        headers: { ...headers, ...(req.body ? { 'content-type': 'application/json' } : {}) },
        body: req.body || undefined,
        signal: AbortSignal.timeout(RELAY_TIMEOUT_MS),
        redirect: 'error',
      })
      return { status: res.status, text: await res.text().catch(() => '') }
    },
    async unauthorized() {
      registered = false
    },
  }
}

let client: { origin: string; relay: RelayClient } | null = null

/** The relay at CONNECT_RELAY_URL, or null when it is not set. One client per origin (it keeps the offer cache). */
export function liveRelay(): RelayClient | null {
  const raw = env.CONNECT_RELAY_URL?.trim()
  if (!raw) return null
  const origin = relayOrigin(raw)
  if (client?.origin !== origin) client = { origin, relay: createRelayClient(liveRelayIdentity(origin)) }
  return client.relay
}
