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
 *
 * Settings → Sign-in apps (`settings.oauth_app_set`, table `oauth_app`) is the second source: an
 * admin pastes the client there. Same spirit, no silent precedence: only Settings → used; only the
 * server env → used (boxes set up before keep working); both with equal values → fine; both with a
 * different value → a conflict naming the provider, neither is used. `source` says which one is used.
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

/** Where a provider's client comes from: Settings → Sign-in apps, or the os workload's env. */
export type ClientSource = 'settings' | 'server'

export type ClientSettings = {
  configured: boolean
  /** Which source is used (null: none is complete, or they conflict). */
  source: ClientSource | null
  /** Generic setting names still to set (empty when configured or in conflict). */
  missing: string[]
  /** The provider runs on Calendar's former setting names: rename them to the generic ones. */
  usesFormerNames: boolean
  /**
   * Two sources disagree, neither is used; a whole sentence naming the provider: a generic and a
   * former env name with different values, or the server env and Settings with different values.
   */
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

/** The env alone (see the header for the former-name rule); `source` is 'server' when configured. */
function resolveEnvSettings(provider: OAuthProviderId, env: Env): Omit<ClientSettings, 'source'> & { anySet: boolean } {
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
      anySet: true,
      configured: false,
      missing: [],
      usesFormerNames: false,
      conflict: `${PROVIDER_LABEL[provider]} sign-in is not configured: ${pairs} differ: remove the former ${conflicts.length === 1 ? 'name' : 'names'} (ee secret set os) so one value is used`,
      values: null,
    }
  }
  const chosen = anyGeneric
    ? generic
    : generic.map((s) => ({ ...s, value: read(def.formerSettings[s.field]) }))
  const anySet = chosen.some((s) => s.value !== null)
  const usesFormerNames = !anyGeneric && chosen.every((s) => s.value !== null)
  const missing = (usesFormerNames ? [] : generic.filter((s) => s.value === null)).map((s) => s.name)
  if (missing.length > 0) return { anySet, configured: false, missing, usesFormerNames: false, conflict: null, values: null }
  const v = (f: Field) => chosen.find((s) => s.field === f)?.value ?? null
  return { anySet, configured: true, missing: [], usesFormerNames, conflict: null, values: { clientId: v('clientId')!, clientSecret: v('clientSecret')!, tenant: v('tenant') } }
}

/**
 * Which source a provider's client comes from: the env (with its former-name rule) and the app an
 * admin stored in Settings → Sign-in apps (`stored`, secret already opened; null: none). See the header.
 */
export function resolveClientSettings(provider: OAuthProviderId, env: Env, stored: ClientValues | null): ClientSettings {
  const { anySet, ...fromEnv } = resolveEnvSettings(provider, env)
  if (!stored) return { ...fromEnv, source: fromEnv.configured ? 'server' : null }
  if (!anySet) return { configured: true, source: 'settings', missing: [], usesFormerNames: false, conflict: null, values: { ...stored } }
  const same =
    fromEnv.values !== null &&
    fromEnv.values.clientId === stored.clientId &&
    fromEnv.values.clientSecret === stored.clientSecret &&
    fromEnv.values.tenant === stored.tenant
  if (same) return { configured: true, source: 'settings', missing: [], usesFormerNames: fromEnv.usesFormerNames, conflict: null, values: { ...stored } }
  return {
    configured: false,
    source: null,
    missing: [],
    usesFormerNames: false,
    conflict: `${PROVIDER_LABEL[provider]} sign-in is set on the server and in Settings with different values; remove one`,
    values: null,
  }
}

/** The not-configured message: an admin sets the app up in Settings (the env route is in plan/calendar-oauth-setup.md). */
export const notSetUpMessage = (provider: OAuthProviderId): string =>
  `${PROVIDER_LABEL[provider]} sign-in is not set up yet: an admin adds it in Settings → Sign-in apps.`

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

/** The provider's client from resolved settings; throws OAuthError('not_configured') when it is missing or conflicting. */
export function clientConfig(provider: OAuthProviderId, s: ClientSettings): ClientConfig {
  if (s.conflict) throw new OAuthError('not_configured', `${s.conflict}.`)
  if (!s.values) throw new OAuthError('not_configured', notSetUpMessage(provider))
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

/** Where the makers' sign-in relay hands a sign-in back (plan/phase-connect-relay.md §3: `?handoff=<id>` appended). */
export const relayCallbackPath = (provider: OAuthProviderId): string => `/api/oauth/${provider}/relay`

/** The env setting names of a provider (generic), e.g. to say which ones an admin could set on the server. */
export const envSettingNames = (provider: OAuthProviderId): string[] => DEFS[provider].settings.map(([, name]) => name)

/** Whether a provider's client needs a tenant (Microsoft: `common` or the directory id). */
export const needsTenant = (provider: OAuthProviderId): boolean => DEFS[provider].settings.some(([f]) => f === 'tenant')
