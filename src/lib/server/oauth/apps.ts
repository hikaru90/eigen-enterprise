import type { AppSeal } from './seal'
import { OAuthError } from './errors'
import { signInWay, type RelayClient } from './relay'
import { MODULE_CALLBACK_PATHS, MODULE_SCOPES, type ScopeUse } from './module-uses'
import {
  OAUTH_PROVIDERS,
  PROVIDER_LABEL,
  genericCallbackPath,
  identityScopes,
  needsTenant,
  resolveClientSettings,
  type ClientSource,
  type ClientValues,
  type Env,
  type OAuthProviderId,
} from './providers'

/**
 * Settings → Sign-in apps: the company's OAuth client per provider as an admin pastes it (table
 * oauth_app, migration 0265), next to the server env (`ee secret set os`, providers.ts has the rule
 * between the two). The client secret is sealed at rest (seal.ts appSeal), opened only to sign in or
 * to compare with the env, and never leaves this file: a read says whether there is one.
 */

export type OAuthAppRow = {
  provider: OAuthProviderId
  clientId: string
  clientSecretSealed: string
  tenant: string | null
  updatedBy: string
  updatedAt: Date
}

export type OAuthAppStore = {
  get(provider: OAuthProviderId): Promise<OAuthAppRow | null>
  /** Inserts or replaces the provider's app. */
  put(row: OAuthAppRow): Promise<void>
  /** Deletes the provider's app; false when there was none. */
  remove(provider: OAuthProviderId): Promise<boolean>
}

export function memoryOAuthAppStore(): OAuthAppStore & { rows: Map<OAuthProviderId, OAuthAppRow> } {
  const rows = new Map<OAuthProviderId, OAuthAppRow>()
  return {
    rows,
    get: async (p) => (rows.has(p) ? { ...rows.get(p)! } : null),
    put: async (row) => void rows.set(row.provider, { ...row }),
    remove: async (p) => rows.delete(p),
  }
}

/** What the host OAuth service reads: the stored app with its secret opened (null: none stored). */
export type OAuthApps = { read(provider: OAuthProviderId): Promise<ClientValues | null> }

export function sealedOAuthApps(store: OAuthAppStore, seal: () => AppSeal): OAuthApps {
  return {
    async read(provider) {
      const row = await store.get(provider)
      if (!row) return null
      return { clientId: row.clientId, clientSecret: seal().open(row.clientSecretSealed, provider), tenant: row.tenant }
    },
  }
}

/** One provider as Settings → Sign-in apps shows it (never the secret). */
export type OAuthAppEntry = {
  provider: OAuthProviderId
  label: string
  configured: boolean
  source: ClientSource | null
  clientId: string | null
  hasSecret: boolean
  tenant: string | null
  conflict: string | null
  missing: string[]
  /** The full callback URLs to register at the provider (all of them, on the one client). */
  redirectUris: string[]
  /** The scopes to allow at the provider: the identity ones, then each module's. */
  scopes: ScopeUse[]
  /** How sign-ins go now (plan/phase-connect-relay.md §4): own app, the makers' relay, or null (relayReason says why). */
  via: 'own' | 'relay' | null
  relayReason: string | null
  /** The technical why behind relayReason (for agents and logs; on hosted, relayReason is only the plain sentence). */
  relayDetail: string | null
}

export type OAuthAppsAdminDeps = {
  store: OAuthAppStore
  seal: () => AppSeal
  env: Env
  /** This instance's public origin (the callback URLs are built on it). */
  origin: () => string
  /** The makers' sign-in relay at CONNECT_RELAY_URL (null: no relay configured). */
  relay: () => RelayClient | null
  /** A hosted instance (managed by eigenEnterprise Cloud): relayReason never asks for env vars or pasted apps. Omitted = self-hosted. */
  hosted?: boolean
  now?: () => Date
}

export type OAuthAppInput = { provider: OAuthProviderId; clientId: string; clientSecret: string; tenant?: string | null }

const IDENTITY_USE = 'Sign-in (the account’s address; staying connected)'

export async function oauthAppEntry(deps: OAuthAppsAdminDeps, provider: OAuthProviderId): Promise<OAuthAppEntry> {
  const origin = deps.origin()
  const row = await deps.store.get(provider)
  const stored = row ? { clientId: row.clientId, clientSecret: deps.seal().open(row.clientSecretSealed, provider), tenant: row.tenant } : null
  const s = resolveClientSettings(provider, deps.env, stored)
  const fromEnv = resolveClientSettings(provider, deps.env, null).values
  const scopes = [...identityScopes(provider).map((scope) => ({ scope, usedBy: IDENTITY_USE })), ...MODULE_SCOPES[provider]]
  // Every scope any module asks for: the relay is the way only when it offers all of them.
  const way = await signInWay(s, deps.relay(), provider, [...new Set(scopes.map((u) => u.scope))], { hosted: Boolean(deps.hosted) })
  return {
    provider,
    label: PROVIDER_LABEL[provider],
    configured: s.configured,
    source: s.source,
    clientId: row?.clientId ?? fromEnv?.clientId ?? null,
    hasSecret: row !== null || fromEnv !== null,
    tenant: row ? row.tenant : (fromEnv?.tenant ?? null),
    conflict: s.conflict,
    missing: s.missing,
    redirectUris: [genericCallbackPath(provider), ...MODULE_CALLBACK_PATHS[provider]].map((p) => new URL(p, origin).href),
    scopes,
    via: way.via,
    relayReason: way.relayReason,
    relayDetail: way.relayDetail,
  }
}

export async function oauthAppEntries(deps: OAuthAppsAdminDeps): Promise<{ origin: string; providers: OAuthAppEntry[] }> {
  const origin = deps.origin()
  return { origin, providers: await Promise.all(OAUTH_PROVIDERS.map((p) => oauthAppEntry(deps, p))) }
}

/** A value pasted from a provider console: trimmed, one line, no inner whitespace. */
function pasted(name: string, raw: string): string {
  const v = raw.trim()
  if (!v) throw new OAuthError('invalid', `${name} is empty`)
  if (/\s/.test(v)) throw new OAuthError('invalid', `${name} has spaces or line breaks in it: paste only the value`)
  return v
}

export async function setOAuthApp(deps: OAuthAppsAdminDeps, input: OAuthAppInput, actor: string): Promise<OAuthAppEntry> {
  const { provider } = input
  const label = PROVIDER_LABEL[provider]
  const clientId = pasted(`${label} client ID`, input.clientId)
  const clientSecret = pasted(`${label} client secret`, input.clientSecret)
  let tenant: string | null = null
  if (needsTenant(provider)) {
    if (input.tenant == null) throw new OAuthError('invalid', `${label} needs a tenant: common (any directory and personal accounts) or your directory (tenant) id`)
    tenant = pasted(`${label} tenant`, input.tenant)
  } else if (input.tenant != null && input.tenant.trim()) {
    throw new OAuthError('invalid', `${label} takes no tenant`)
  }
  await deps.store.put({
    provider,
    clientId,
    clientSecretSealed: deps.seal().seal(clientSecret, provider),
    tenant,
    updatedBy: actor,
    updatedAt: deps.now ? deps.now() : new Date(),
  })
  return oauthAppEntry(deps, provider)
}

export async function clearOAuthApp(deps: OAuthAppsAdminDeps, provider: OAuthProviderId): Promise<{ cleared: boolean }> {
  return { cleared: await deps.store.remove(provider) }
}
