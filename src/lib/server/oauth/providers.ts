import { OAuthError } from './errors'

/**
 * The OAuth providers the host signs people in with (plan/phase-seo-modules.md S5): Google and
 * Microsoft identity, authorization code + PKCE (S256), with the company's own OAuth client per
 * provider, shared by every module that uses that provider.
 *
 * Client settings (names of `ee secret set os <NAME>` secrets / env vars) are per provider:
 * `GOOGLE_OAUTH_CLIENT_ID/SECRET`, `MICROSOFT_OAUTH_CLIENT_ID/SECRET/TENANT`. Before S5 these were
 * Calendar's (`GOOGLE_CALENDAR_CLIENT_*`, `MICROSOFT_CALENDAR_CLIENT_*`/`_TENANT`). Those former names
 * are read only while NO generic name of that provider is set, and the status says so
 * (`usesFormerNames`), so a box set up for Calendar keeps working and is visibly asked to rename.
 * Setting a generic name switches that provider to the generic names entirely; a former name with a
 * different value next to it is refused as a conflict, never guessed.
 */

export const OAUTH_PROVIDERS = ['google', 'microsoft'] as const
export type OAuthProviderId = (typeof OAUTH_PROVIDERS)[number]

export const PROVIDER_LABEL: Record<OAuthProviderId, string> = { google: 'Google', microsoft: 'Microsoft' }

type Field = 'clientId' | 'clientSecret' | 'tenant'

type ProviderDef = {
  /** Field → generic setting name, in the order they are reported. */
  settings: ReadonlyArray<readonly [Field, string]>
  /** Field → the former (Calendar) name of the same setting. */
  formerSettings: Partial<Record<Field, string>>
  /** Asked for on every sign-in: they give the account's address and a refresh token. */
  identityScopes: readonly string[]
}

const DEFS: Record<OAuthProviderId, ProviderDef> = {
  google: {
    settings: [
      ['clientId', 'GOOGLE_OAUTH_CLIENT_ID'],
      ['clientSecret', 'GOOGLE_OAUTH_CLIENT_SECRET'],
    ],
    formerSettings: { clientId: 'GOOGLE_CALENDAR_CLIENT_ID', clientSecret: 'GOOGLE_CALENDAR_CLIENT_SECRET' },
    identityScopes: ['openid', 'email'],
  },
  microsoft: {
    settings: [
      ['clientId', 'MICROSOFT_OAUTH_CLIENT_ID'],
      ['clientSecret', 'MICROSOFT_OAUTH_CLIENT_SECRET'],
      ['tenant', 'MICROSOFT_OAUTH_TENANT'],
    ],
    formerSettings: { clientId: 'MICROSOFT_CALENDAR_CLIENT_ID', clientSecret: 'MICROSOFT_CALENDAR_CLIENT_SECRET', tenant: 'MICROSOFT_CALENDAR_TENANT' },
    identityScopes: ['offline_access', 'User.Read'],
  },
}

export type Env = Record<string, string | undefined>

export type ClientValues = { clientId: string; clientSecret: string; tenant: string | null }

export type ClientSettings = {
  configured: boolean
  /** Generic setting names still to set (empty when configured or in conflict). */
  missing: string[]
  /** The provider runs on Calendar's former setting names: rename them to the generic ones. */
  usesFormerNames: boolean
  /** A generic and a former name are both set with different values: neither is used. */
  conflict: string | null
  values: ClientValues | null
}

export function parseProvider(raw: unknown): OAuthProviderId {
  if (typeof raw === 'string' && (OAUTH_PROVIDERS as readonly string[]).includes(raw)) return raw as OAuthProviderId
  throw new OAuthError('invalid', `provider must be one of ${OAUTH_PROVIDERS.join(', ')}, got ${JSON.stringify(raw)}`)
}

export function identityScopes(provider: OAuthProviderId): readonly string[] {
  return DEFS[provider].identityScopes
}

/** Which settings a provider's client comes from (see the header for the former-name rule). */
export function resolveClientSettings(provider: OAuthProviderId, env: Env): ClientSettings {
  const def = DEFS[provider]
  const read = (name: string | undefined) => (name ? env[name]?.trim() || null : null)
  const generic = def.settings.map(([field, name]) => ({ field, name, value: read(name) }))
  const anyGeneric = generic.some((s) => s.value !== null)
  const conflicts = generic
    .map((s) => ({ ...s, former: def.formerSettings[s.field], formerValue: read(def.formerSettings[s.field]) }))
    .filter((s) => s.value !== null && s.formerValue !== null && s.value !== s.formerValue)
  if (conflicts.length > 0) {
    const pairs = conflicts.map((s) => `${s.name} and ${s.former}`).join(', ')
    return {
      configured: false,
      missing: [],
      usesFormerNames: false,
      conflict: `${pairs} differ: remove the former ${conflicts.length === 1 ? 'name' : 'names'} (ee secret set os) so one value is used`,
      values: null,
    }
  }
  const chosen = anyGeneric
    ? generic
    : generic.map((s) => ({ ...s, value: read(def.formerSettings[s.field]) }))
  const usesFormerNames = !anyGeneric && chosen.every((s) => s.value !== null)
  const missing = (usesFormerNames ? [] : generic.filter((s) => s.value === null)).map((s) => s.name)
  if (missing.length > 0) return { configured: false, missing, usesFormerNames: false, conflict: null, values: null }
  const v = (f: Field) => chosen.find((s) => s.field === f)?.value ?? null
  return { configured: true, missing: [], usesFormerNames, conflict: null, values: { clientId: v('clientId')!, clientSecret: v('clientSecret')!, tenant: v('tenant') } }
}

/** A provider's OAuth client as one sign-in uses it. */
export type ClientConfig = {
  provider: OAuthProviderId
  clientId: string
  clientSecret: string
  authorizeUrl: string
  tokenUrl: string
  /** Extra authorization-request parameters the provider needs. */
  authorizeParams: Record<string, string>
}

/** The provider's client from the env; throws OAuthError('not_configured') naming what is missing or conflicting. */
export function clientConfig(provider: OAuthProviderId, env: Env): ClientConfig {
  const s = resolveClientSettings(provider, env)
  if (s.conflict) throw new OAuthError('not_configured', `${PROVIDER_LABEL[provider]} sign-in is not configured: ${s.conflict}.`)
  if (!s.values) {
    throw new OAuthError(
      'not_configured',
      `${PROVIDER_LABEL[provider]} sign-in is not configured: set ${s.missing.join(', ')} (ee secret set os <NAME>, see plan/calendar-oauth-setup.md).`,
    )
  }
  const { clientId, clientSecret, tenant } = s.values
  if (provider === 'google') {
    return {
      provider,
      clientId,
      clientSecret,
      authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
      tokenUrl: 'https://oauth2.googleapis.com/token',
      // A refresh token every time (offline + consent), so a reconnect never ends up without one.
      authorizeParams: { access_type: 'offline', prompt: 'consent' },
    }
  }
  const t = encodeURIComponent(tenant!)
  return {
    provider,
    clientId,
    clientSecret,
    authorizeUrl: `https://login.microsoftonline.com/${t}/oauth2/v2.0/authorize`,
    tokenUrl: `https://login.microsoftonline.com/${t}/oauth2/v2.0/token`,
    authorizeParams: { response_mode: 'query' },
  }
}

/** The generic callback every module's sign-in returns to, unless the module keeps its own URL. */
export const genericCallbackPath = (provider: OAuthProviderId): string => `/api/oauth/${provider}/callback`
