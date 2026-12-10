import type { RequestHandler } from './$types'
import { redirect } from '@sveltejs/kit'
import { oauthRelayLocation } from '$lib/server/oauth/callback'

/**
 * Where the makers' sign-in relay sends the person back (plan/phase-connect-relay.md §4) after a
 * module's sign-in through eigenEnterprise's own Google / Microsoft app: `?s=<state>&handoff=<id>`.
 * The state names the module, the person and where to return; the handoff becomes the module's
 * sealed grant (via relay).
 */
export const GET: RequestHandler = async ({ params, url, locals }) => {
  redirect(303, await oauthRelayLocation({ provider: params.provider, url, signedInAs: locals.user?.id ?? null }))
}
