import type { OAuthProviderId } from '../../contracts/sdk/official'

/**
 * The scopes the makers' Google / Microsoft app is verified for (plan/phase-connect-relay.md §2,
 * "Fixed scopes"): the relay signs in for these and nothing else. A scope outside the list is
 * refused (`scope_not_offered`), never dropped silently. Adding one here means the app's consent
 * screen and verification cover it first (R3).
 */
export const RELAY_SCOPES: Record<OAuthProviderId, readonly string[]> = {
  google: ['openid', 'email', 'https://www.googleapis.com/auth/calendar.events', 'https://www.googleapis.com/auth/webmasters.readonly'],
  microsoft: ['offline_access', 'User.Read', 'Calendars.ReadWrite'],
}

/** The requested scopes the relay does not offer for this provider (empty: all offered). Exact match only. */
export function scopesNotOffered(provider: OAuthProviderId, scopes: readonly string[]): string[] {
  const offered = RELAY_SCOPES[provider]
  return scopes.filter((s) => !offered.includes(s))
}

/** The relay's own callback path at the provider (registered as a redirect URI on the makers' app). */
export const relayCallbackPath = (provider: OAuthProviderId): string => `/api/hub/connect/${provider}/callback`

/**
 * Where a start may send the person back: https, no credentials, no fragment, and the path is the
 * instance's relay route for this provider (`…/api/oauth/<provider>/relay`). A query is kept (the
 * instance may carry its own state in it); `handoff` is the relay's and may not be preset.
 * Returns the parsed URL or the reason it is refused.
 */
export function checkReturnTo(provider: OAuthProviderId, raw: string): { ok: true; url: URL } | { ok: false; reason: string } {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return { ok: false, reason: 'returnTo is not an absolute URL' }
  }
  if (u.protocol !== 'https:') return { ok: false, reason: 'returnTo must be https' }
  if (u.username || u.password) return { ok: false, reason: 'returnTo may not carry credentials' }
  if (u.hash) return { ok: false, reason: 'returnTo may not carry a fragment' }
  if (!u.pathname.endsWith(`/api/oauth/${provider}/relay`)) return { ok: false, reason: `returnTo must end in /api/oauth/${provider}/relay` }
  if (u.searchParams.has('handoff')) return { ok: false, reason: 'returnTo may not carry a handoff parameter' }
  return { ok: true, url: u }
}
