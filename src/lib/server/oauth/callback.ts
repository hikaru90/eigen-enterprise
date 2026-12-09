import { error } from '@sveltejs/kit'
import { OAUTH_ERROR_STATUS, OAuthError } from './errors'

/**
 * A provider's answer on a callback URL (the generic `/api/oauth/<provider>/callback`, or a URL a
 * module keeps from before the host service): `?code&state`, or `?error`. Returns where to send the
 * person (the path the module gave when it started); every refusal is shown, never swallowed.
 */
export async function oauthCallbackLocation(input: { provider: string | undefined; url: URL; signedInAs: string | null }): Promise<string> {
  const { hostOAuth } = await import('./live')
  try {
    const out = await hostOAuth().completeCallback({
      provider: input.provider,
      state: input.url.searchParams.get('state'),
      code: input.url.searchParams.get('code'),
      error: input.url.searchParams.get('error'),
      errorDescription: input.url.searchParams.get('error_description'),
      signedInAs: input.signedInAs,
    })
    return out.returnTo
  } catch (err) {
    if (err instanceof OAuthError) error(OAUTH_ERROR_STATUS[err.code], err.message)
    throw err
  }
}
