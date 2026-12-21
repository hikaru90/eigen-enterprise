/**
 * Failures of the host OAuth service (plan/phase-seo-modules.md S5) with their HTTP meaning. Messages
 * name what is wrong and what to do; they never carry a token, a code or a client secret.
 */
export class OAuthError extends Error {
  constructor(
    readonly code: 'invalid' | 'forbidden' | 'not_found' | 'upstream' | 'revoked' | 'not_configured' | 'unavailable',
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options)
    this.name = 'OAuthError'
  }
}

export const OAUTH_ERROR_STATUS: Record<OAuthError['code'], number> = {
  invalid: 400,
  forbidden: 403,
  not_found: 404,
  /** The provider refused (token endpoint, profile read). */
  upstream: 502,
  /** The provider withdrew a stored grant (invalid_grant, the relay's grant_revoked): the person connects again. */
  revoked: 409,
  /** The provider's client settings are missing or conflict: the message names them. */
  not_configured: 503,
  /** The module that started the sign-in is switched off or not loaded. */
  unavailable: 503,
}
