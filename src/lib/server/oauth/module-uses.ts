import type { OAuthProviderId } from './providers'

/**
 * What the modules ask of each provider's OAuth client, for Settings → Sign-in apps (what to register
 * at Google / Microsoft). The declarations themselves (`ctx.oauth.client(...)`) only exist while a
 * module is loaded, and an admin registers the app before switching modules on, so this is a list
 * kept next to the providers; module-uses.spec.ts asserts it matches the modules' declarations.
 */

export type ScopeUse = { scope: string; usedBy: string }

/** Scopes modules declare per provider (the host adds the identity scopes, providers.ts). */
export const MODULE_SCOPES: Record<OAuthProviderId, readonly ScopeUse[]> = {
  google: [
    { scope: 'https://www.googleapis.com/auth/calendar.events', usedBy: 'Calendar' },
    { scope: 'https://www.googleapis.com/auth/webmasters.readonly', usedBy: 'Search Console' },
  ],
  microsoft: [{ scope: 'Calendars.ReadWrite', usedBy: 'Calendar' }],
}

/** Callback paths modules keep besides the generic one (registered at the provider before the host service). */
export const MODULE_CALLBACK_PATHS: Record<OAuthProviderId, readonly string[]> = {
  google: ['/api/calendar/oauth/google/callback'],
  microsoft: ['/api/calendar/oauth/microsoft/callback'],
}
