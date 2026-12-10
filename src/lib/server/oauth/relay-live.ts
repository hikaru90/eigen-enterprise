import { signHubRequest } from '$lib/contribute/contract'
import { getPort } from '$lib/module-host/ports'
import type { ContributeInstallIdentity } from '$lib/ports/contribute'
import { env } from '$lib/server/env/private-env'
import { createRelayClient, type RelayClient, type RelayIdentity } from './relay'

/**
 * The live sign-in relay client (plan/phase-connect-relay.md §4): the hub at CONTRIBUTE_HUB_URL (no
 * default: unset = no relay), reached with the install's one identity, Contribute's port
 * `contribute.install-identity` (looked up on every call, as the traces phone-home and the module
 * hub's publish signer do): its key signs each request exactly like the other hub routes, and its
 * registration (`traceHub.ready`, which registers when needed) is "the install is registered".
 */

export const RELAY_TIMEOUT_MS = 15_000

const identity = () => getPort<ContributeInstallIdentity>('contribute.install-identity')

function hubOrigin(raw: string): string {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    throw new Error(`CONTRIBUTE_HUB_URL is not a URL: ${JSON.stringify(raw)}`)
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error(`CONTRIBUTE_HUB_URL must be http(s), got ${u.protocol}`)
  return u.origin
}

export function liveRelayIdentity(origin: string, fetchFn: typeof fetch = fetch): RelayIdentity {
  return {
    async ready() {
      const r = await (await identity()).traceHub.ready()
      return r.ok ? null : r.message
    },
    async send(req) {
      const key = await (await identity()).installKey()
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
      await (await identity()).traceHub.unauthorized()
    },
  }
}

let client: { origin: string; relay: RelayClient } | null = null

/** The relay at CONTRIBUTE_HUB_URL, or null when it is not set. One client per origin (it keeps the offer cache). */
export function liveRelay(): RelayClient | null {
  const raw = env.CONTRIBUTE_HUB_URL?.trim()
  if (!raw) return null
  const origin = hubOrigin(raw)
  if (client?.origin !== origin) client = { origin, relay: createRelayClient(liveRelayIdentity(origin)) }
  return client.relay
}
