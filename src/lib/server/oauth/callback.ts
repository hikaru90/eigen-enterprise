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

/**
 * The makers' sign-in relay handing a sign-in back (plan/phase-connect-relay.md §4):
 * `/api/oauth/<provider>/relay?s=<instance state>&handoff=<id>`. Same checks as the provider
 * callback (the state, the person who started it, the module running); the handoff is redeemed with
 * a signed call and the grant stored sealed, via relay. Returns where to send the person.
 */
export async function oauthRelayLocation(input: { provider: string | undefined; url: URL; signedInAs: string | null }): Promise<string> {
  const { hostOAuth } = await import('./live')
  try {
    const out = await hostOAuth().completeRelay({
      provider: input.provider,
      state: input.url.searchParams.get('s'),
      handoff: input.url.searchParams.get('handoff'),
      signedInAs: input.signedInAs,
    })
    return out.returnTo
  } catch (err) {
    if (err instanceof OAuthError) error(OAUTH_ERROR_STATUS[err.code], err.message)
    throw err
  }
}
